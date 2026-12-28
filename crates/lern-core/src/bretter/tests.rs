use std::path::Path;

use serde_json::json;

use super::*;
use crate::lektion::Schwere;

const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";
const THEMA: &str = "01M61H2CKRFX9D24ABQ3HJ2CND";
const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
const BEISPIEL: &str = "01M75B3740M9S346Q3D25VT4F5";
const BEISPIEL_ORDNER: &str = "bretter/01M75B3740M9S346Q3D25VT4F5-brewster-winkel";

fn kopiere(von: &Path, nach: &Path) {
    std::fs::create_dir_all(nach).unwrap();
    for e in std::fs::read_dir(von).unwrap() {
        let e = e.unwrap();
        let ziel = nach.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            kopiere(&e.path(), &ziel);
        } else {
            std::fs::copy(e.path(), ziel).unwrap();
        }
    }
}

fn repo() -> &'static Path {
    Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
}

/// A copy of the example vault, with a device name for writing.
fn beispiel() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    kopiere(&repo().join("docs/beispiel/vault"), dir.path());
    let v = Vault::open(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-12T10:00:00+01:00").unwrap()
}

fn ev(v: Value) -> Event {
    v.as_object().unwrap().clone()
}

fn kopf() -> BrettKopf {
    BrettKopf {
        id: Id::new().to_string(),
        titel: "Brett".into(),
        fach: None,
        thema: None,
        lektion: None,
        cortex: None,
        begleit: None,
        ordner: String::new(),
    }
}

fn zeilen(datei: &str, events: &[Value]) -> Vec<LogZeile> {
    events
        .iter()
        .enumerate()
        .map(|(i, e)| LogZeile {
            datei: datei.into(),
            zeile: i + 1,
            text: e.to_string(),
        })
        .collect()
}

fn t(s: u32) -> String {
    format!("2026-11-11T14:00:{s:02}+01:00")
}

fn text_el(id: &str) -> Value {
    json!({"art": "text", "id": id, "text": "Hallo", "x": 0, "y": 0})
}

fn lege(id: &str, s: u32) -> Value {
    json!({"art": "brett_lege", "element": text_el(id), "t": t(s), "wer": "tutor"})
}

fn ids(st: &BrettStand) -> Vec<&str> {
    st.elemente
        .iter()
        .map(|e| e.element["id"].as_str().unwrap())
        .collect()
}

fn gruende(st: &BrettStand) -> Vec<&str> {
    st.gemeldet.iter().map(|g| g.grund.as_str()).collect()
}

#[test]
fn the_example_board_gives_exactly_the_state_of_the_contract() {
    let (_d, v) = beispiel();
    let st = lesen(&v, BEISPIEL).unwrap();
    assert_eq!(
        (st.elemente.len(), st.verbindungen.len(), st.schritte.len()),
        (6, 1, 4)
    );
    let doc = std::fs::read_to_string(repo().join("docs/format/bretter.md")).unwrap();
    let ab = doc.find("Daraus gerechnet").unwrap();
    let start = ab + doc[ab..].find("```json\n").unwrap() + 8;
    let ende = start + doc[start..].find("```").unwrap();
    let erwartet: Value = serde_json::from_str(&doc[start..ende]).unwrap();
    assert_eq!(serde_json::to_value(&st).unwrap(), erwartet);
    // The example vault itself is clean.
    let (dateien, befunde) = pruefe(&v).unwrap();
    assert_eq!(dateien.len(), 1);
    assert!(befunde.is_empty(), "{befunde:?}");
}

#[test]
fn two_devices_give_the_same_state_whatever_the_order_of_their_files() {
    let a = Id::new().to_string();
    let laptop = zeilen(
        "laptop-2026-11.jsonl",
        &[
            lege(&a, 1),
            json!({"art": "brett_aendere", "id": a, "felder": {"x": 1}, "t": t(5), "wer": "ich"}),
        ],
    );
    let pc = zeilen(
        "pc-2026-11.jsonl",
        &[
            // Same time as the laptop's change: the device decides, `pc` after `laptop`.
            json!({"art": "brett_aendere", "id": a, "felder": {"x": 2}, "t": t(5), "wer": "ich"}),
            json!({"art": "brett_aendere", "id": a, "felder": {"y": 3}, "t": t(0), "wer": "ich"}),
        ],
    );
    let k = kopf();
    let vorwaerts = stand(&k, &[laptop.clone(), pc.clone()].concat());
    let rueckwaerts = stand(&k, &[pc, laptop].concat());
    assert_eq!(vorwaerts, rueckwaerts);
    assert_eq!(vorwaerts.elemente[0].element["x"], 2);
    // The pc's change at 14:00:00 came before the element was laid.
    assert_eq!(vorwaerts.gemeldet.len(), 1);
    assert_eq!(
        (
            vorwaerts.gemeldet[0].datei.as_deref(),
            vorwaerts.gemeldet[0].zeile
        ),
        (Some("pc-2026-11.jsonl"), Some(2))
    );
}

#[test]
fn changing_and_removing_what_does_not_lie_is_skipped_and_reported() {
    let (a, b, c) = (
        Id::new().to_string(),
        Id::new().to_string(),
        Id::new().to_string(),
    );
    let nie = Id::new().to_string();
    let st = stand(
        &kopf(),
        &zeilen(
            "pc-2026-11.jsonl",
            &[
                lege(&a, 1),
                lege(&b, 2),
                json!({"art": "brett_verbinde", "id": c, "von": a, "nach": b, "t": t(3), "wer": "tutor"}),
                json!({"art": "brett_aendere", "id": nie, "felder": {"x": 1}, "t": t(4), "wer": "ich"}),
                json!({"art": "brett_weg", "id": nie, "t": t(5), "wer": "ich"}),
                json!({"art": "brett_weg", "id": a, "t": t(6), "wer": "ich"}),
                // After removal: change and removal are skipped, removal wins.
                json!({"art": "brett_aendere", "id": a, "felder": {"x": 1}, "t": t(7), "wer": "tutor"}),
                json!({"art": "brett_weg", "id": a, "t": t(8), "wer": "ich"}),
                // IDs are never reused.
                lege(&a, 9),
            ],
        ),
    );
    assert_eq!(ids(&st), [b.as_str()]);
    assert!(st.verbindungen.is_empty(), "the connection left with `a`");
    assert_eq!(
        st.gemeldet
            .iter()
            .map(|g| g.zeile.unwrap())
            .collect::<Vec<_>>(),
        [4, 5, 7, 8, 9]
    );
    assert!(gruende(&st)[0].contains("liegt nicht"));
    assert!(gruende(&st)[4].contains("schon"));
}

#[test]
fn changes_replace_fields_null_removes_and_a_broken_change_keeps_the_element() {
    let a = Id::new().to_string();
    let b = Id::new().to_string();
    let c = Id::new().to_string();
    let st = stand(
        &kopf(),
        &zeilen(
            "pc-2026-11.jsonl",
            &[
                json!({"art": "brett_lege", "element": {"art": "kasten", "id": a, "x": 0, "y": 0, "b": 10, "h": 10, "titel": "K"}, "t": t(1), "wer": "tutor", "schritt": 2, "satz": "Erst"}),
                json!({"art": "brett_aendere", "id": a, "felder": {"titel": null, "farbe": "gruen"}, "t": t(2), "wer": "ich"}),
                json!({"art": "brett_aendere", "id": a, "felder": {"b": 0}, "t": t(3), "wer": "ich"}),
                json!({"art": "brett_aendere", "id": a, "felder": {"art": "text"}, "t": t(4), "wer": "ich"}),
                json!({"art": "brett_aendere", "id": a, "felder": {"x": null}, "t": t(5), "wer": "ich"}),
                lege(&b, 6),
                json!({"art": "brett_verbinde", "id": c, "von": a, "nach": b, "t": t(7), "wer": "tutor"}),
                json!({"art": "brett_aendere", "id": c, "felder": {"text": "weil"}, "t": t(8), "wer": "ich"}),
                json!({"art": "brett_aendere", "id": c, "felder": {"von": b}, "t": t(9), "wer": "ich"}),
            ],
        ),
    );
    let k = &st.elemente[0];
    assert_eq!(k.element.get("titel"), None);
    assert_eq!(k.element["farbe"], "gruen");
    assert_eq!(k.element["b"], 10);
    assert_eq!(k.element["x"], 0);
    assert_eq!((k.wer, k.schritt), (Wer::Tutor, Some(2)));
    assert_eq!(st.verbindungen[0].text.as_deref(), Some("weil"));
    assert_eq!(
        st.gemeldet
            .iter()
            .map(|g| g.zeile.unwrap())
            .collect::<Vec<_>>(),
        [3, 4, 5, 9]
    );
    assert!(
        gruende(&st)[0].contains("1 bis 2 000"),
        "{:?}",
        gruende(&st)
    );
}

#[test]
fn connections_to_missing_to_itself_and_twice_are_skipped() {
    let (a, b) = (Id::new().to_string(), Id::new().to_string());
    let v = |von: &str, nach: &str, s| json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": von, "nach": nach, "t": t(s), "wer": "tutor"});
    let st = stand(
        &kopf(),
        &zeilen(
            "pc-2026-11.jsonl",
            &[
                lege(&a, 1),
                lege(&b, 2),
                v(&a, &b, 3),
                v(&a, &b, 4),
                v(&a, &a, 5),
                v(&a, &Id::new().to_string(), 6),
                v(&b, &a, 7),
            ],
        ),
    );
    assert_eq!(st.verbindungen.len(), 2, "the other direction is a new one");
    assert_eq!(
        st.gemeldet
            .iter()
            .map(|g| g.zeile.unwrap())
            .collect::<Vec<_>>(),
        [4, 5, 6]
    );
}

#[test]
fn broken_lines_and_missing_fields_are_reported_other_arts_passed_over() {
    let a = Id::new().to_string();
    let mut z = zeilen(
        "pc-2026-11.jsonl",
        &[
            json!({"art": "brett_lege", "element": text_el(&a), "t": t(1)}),
            json!({"art": "brett_lege", "t": t(2), "wer": "tutor"}),
            json!({"art": "brett_lege", "element": text_el(&a), "wer": "tutor"}),
            json!({"art": "brett_neu_in_v9", "t": t(3), "wer": "tutor"}),
            json!({"art": "brett_lege", "element": {"art": "text", "id": a, "x": 0, "y": 0}, "t": t(4), "wer": "tutor"}),
            json!({"art": "brett_lege", "element": text_el(&a), "satz": "ohne Schritt", "t": t(5), "wer": "tutor"}),
            json!({"art": "brett_lege", "element": text_el(&a), "schritt": 0, "t": t(6), "wer": "tutor"}),
        ],
    );
    z.push(LogZeile {
        datei: "pc-2026-11.jsonl".into(),
        zeile: 8,
        text: "{\"art\":\"brett_le".into(),
    });
    z.push(LogZeile {
        datei: "pc-2026-11.jsonl".into(),
        zeile: 9,
        text: format!("{{\"x\":\"{}\"}}", "a".repeat(MAX_ZEILE)),
    });
    let st = stand(&kopf(), &z);
    assert!(st.elemente.is_empty());
    assert_eq!(
        st.gemeldet
            .iter()
            .map(|g| g.zeile.unwrap())
            .collect::<Vec<_>>(),
        [1, 2, 3, 5, 6, 7, 8, 9]
    );
    let g = gruende(&st);
    assert!(g[0].contains("`wer`"));
    assert!(g[1].contains("`element`"));
    assert!(g[2].contains("`t`"));
    assert!(g[3].contains("text"));
    assert!(g[6].contains("JSON"));
    assert!(g[7].contains("64 KB"));
}

#[test]
fn an_unknown_art_stays_counts_and_can_be_connected_changed_and_removed() {
    let (a, b, c) = (
        Id::new().to_string(),
        Id::new().to_string(),
        Id::new().to_string(),
    );
    let z = zeilen(
        "pc-2026-11.jsonl",
        &[
            json!({"art": "brett_lege", "element": {"art": "hologramm", "id": a, "punkte": [[0, 0], [1, 1]]}, "schritt": 3, "t": t(1), "wer": "ich"}),
            lege(&b, 2),
            json!({"art": "brett_verbinde", "id": c, "von": a, "nach": b, "t": t(3), "wer": "tutor"}),
            json!({"art": "brett_aendere", "id": a, "felder": {"farbe": "rot"}, "t": t(4), "wer": "ich"}),
        ],
    );
    let st = stand(&kopf(), &z);
    assert_eq!(
        st.fremde,
        [Fremd {
            id: a.clone(),
            art: "hologramm".into(),
            wer: Wer::Ich,
            schritt: Some(3)
        }]
    );
    assert_eq!(ids(&st), [b.as_str()]);
    assert_eq!(st.verbindungen.len(), 1);
    assert_eq!(st.schritte[0].nr, 3, "it counts in its step");
    assert!(st.gemeldet.is_empty(), "changed unchecked");

    // A field or colour of a newer version is left out of the state, the element stays.
    let n = Id::new().to_string();
    let st = stand(
        &kopf(),
        &zeilen(
            "pc-2026-11.jsonl",
            &[
                json!({"art": "brett_lege", "element": {"art": "text", "id": n, "x": 4, "y": 0, "text": "a", "farbe": "neongelb", "schatten": true}, "t": t(1), "wer": "ich"}),
            ],
        ),
    );
    assert_eq!(
        Value::Object(st.elemente[0].element.clone()),
        json!({"art": "text", "id": n, "x": 4, "y": 0, "text": "a"})
    );

    let (_d, v) = beispiel();
    let e = anhaengen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_lege", "element": {"art": "hologramm", "id": Id::new().to_string()}, "wer": "ich"})),
        jetzt(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("kennt"), "{e}");
}

#[test]
fn steps_have_their_last_sentence_and_elements_without_a_step_belong_to_none() {
    let (a, b, c) = (
        Id::new().to_string(),
        Id::new().to_string(),
        Id::new().to_string(),
    );
    let z = zeilen(
        "pc-2026-11.jsonl",
        &[
            json!({"art": "brett_lege", "element": text_el(&a), "schritt": 2, "satz": "alt", "t": t(1), "wer": "tutor"}),
            json!({"art": "brett_lege", "element": text_el(&b), "schritt": 2, "satz": "neu", "t": t(2), "wer": "tutor"}),
            json!({"art": "brett_lege", "element": text_el(&c), "t": t(3), "wer": "ich"}),
        ],
    );
    let st = stand(&kopf(), &z);
    assert_eq!(
        st.schritte,
        [Schritt {
            nr: 2,
            satz: Some("neu".into())
        }]
    );
    assert_eq!(st.elemente[2].schritt, None);
}

#[test]
fn a_board_is_created_listed_and_written_to_through_the_checks() {
    let (_d, v) = beispiel();
    assert!(anlegen(&v, " ", None, None, None).is_err());
    assert!(
        anlegen(&v, "B", Some(THEMA), None, None).is_err(),
        "a topic is no subject"
    );
    assert!(anlegen(&v, "B", None, None, Some(&Id::new().to_string())).is_err());
    let k = anlegen(&v, "Federpendel", None, Some(THEMA), None).unwrap();
    assert!(k.ordner.starts_with("bretter/") && k.ordner.ends_with("-federpendel"));
    let text = std::fs::read_to_string(v.root().join(&k.ordner).join(DATEI)).unwrap();
    assert!(text.contains("typ: brett") && text.contains(THEMA));
    assert!(!v.path(ORDNER).read_dir().unwrap().any(|e| e
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with('.')));

    let liste = liste(&v).unwrap();
    assert_eq!(liste.len(), 2);
    let neu = liste.iter().find(|b| b.id == k.id).unwrap();
    assert_eq!(neu.fach.as_deref(), Some(FACH), "the topic's subject");

    let a = Id::new().to_string();
    let pfad = anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_lege", "element": text_el(&a), "wer": "ich", "t": "2020-01-01T00:00:00Z"})),
        jetzt(),
    )
    .unwrap();
    assert!(pfad.ends_with("pc-2026-11.jsonl"), "`t` is now: {pfad:?}");
    let zeile = std::fs::read_to_string(&pfad).unwrap();
    assert!(zeile.starts_with("{\"art\":\"brett_lege\",\"element\":{\"art\":\"text\""));
    // Everything the state would skip is refused, nothing is appended.
    let nein = |e: Value| {
        anhaengen(&v, &k.id, ev(e), jetzt())
            .unwrap_err()
            .to_string()
    };
    assert!(
        nein(json!({"art": "brett_lege", "element": text_el(&a), "wer": "ich"})).contains("schon")
    );
    let s = nein(json!({"art": "brett_aendere", "id": a, "felder": {"x": 12000}, "wer": "ich"}));
    assert!(
        s.contains("brett_aendere") && s.contains("`x`") && s.contains("10 000"),
        "{s}"
    );
    assert!(
        nein(json!({"art": "brett_weg", "id": Id::new().to_string(), "wer": "ich"}))
            .contains("liegt nicht")
    );
    assert!(nein(json!({"art": "brett_xyz", "wer": "ich"})).contains("`art`"));
    assert!(nein(
        json!({"art": "brett_aendere", "id": a, "felder": {"farbe": "neongelb"}, "wer": "ich"})
    )
    .contains("`farbe`"));
    for k in ["id", "art", "wer", "schritt", "satz"] {
        let s = nein(json!({"art": "brett_aendere", "id": a, "felder": {k: 1}, "wer": "ich"}));
        assert!(s.contains(&format!("`{k}`")), "{s}");
    }
    let t_fehlt = Id::new().to_string();
    let s = nein(
        json!({"art": "brett_lege", "element": {"art": "tafel", "id": t_fehlt, "ziel": Id::new().to_string(), "x": 0, "y": 0, "b": 10, "h": 10}, "wer": "tutor"}),
    );
    assert!(s.contains("`ziel`"), "{s}");
    let s = nein(
        json!({"art": "brett_lege", "element": {"art": "text", "id": Id::new().to_string(), "x": 0, "y": 0, "text": "x".repeat(MAX_TEXT + 1)}, "wer": "tutor"}),
    );
    assert!(s.contains("1 bis 2000"), "{s}");
    // Written strictly: no field the `art` does not have, also not in `felder` (from the tutor it
    // is left out instead, TW1).
    let s = nein(
        json!({"art": "brett_lege", "element": {"art": "text", "id": Id::new().to_string(), "x": 0, "y": 0, "text": "x", "neu": 1}, "wer": "ich"}),
    );
    assert!(s.contains("`neu`"), "{s}");
    let s = nein(
        json!({"art": "brett_lege", "element": {"art": "text", "id": Id::new().to_string(), "x": 0, "y": 0, "text": "x", "farbe": "neongelb"}, "wer": "tutor"}),
    );
    assert!(s.contains("`farbe`"), "{s}");
    let s = nein(json!({"art": "brett_aendere", "id": a, "felder": {"h": 3}, "wer": "ich"}));
    assert!(s.contains("`h`"), "{s}");
    assert_eq!(std::fs::read_to_string(&pfad).unwrap(), zeile);
    // An applet that is there and a tafel that is there.
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_lege", "element": {"art": "applet", "id": Id::new().to_string(), "ziel": "test-feder", "x": 0, "y": 0, "b": 10, "h": 10}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    let tafel = tafeln::schreiben(
        &v,
        &tafeln::neu(
            &v,
            "T",
            tafeln::Quelle::Html("<p>x</p>"),
            None,
            &[],
            jetzt(),
        )
        .unwrap(),
    )
    .unwrap();
    let karte = Id::new().to_string();
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_lege", "element": {"art": "tafel", "id": karte, "ziel": tafel.id, "x": 0, "y": 0, "b": 10, "h": 10}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    assert!(nein(json!({"art": "brett_aendere", "id": karte, "felder": {"ziel": Id::new().to_string()}, "wer": "tutor"})).contains("`ziel`"));
    assert_eq!(lesen(&v, &k.id).unwrap().elemente.len(), 3);
    // `null` removes an optional field, also the colour.
    let f = Id::new().to_string();
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_lege", "element": {"art": "text", "id": f, "x": 0, "y": 0, "text": "x", "farbe": null}, "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    for farbe in [json!("rot"), Value::Null] {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_aendere", "id": f, "felder": {"farbe": farbe}, "wer": "ich"})),
            jetzt(),
        )
        .unwrap();
    }
    let st = lesen(&v, &k.id).unwrap();
    let el = &st.elemente.last().unwrap().element;
    assert_eq!(el["id"], f.as_str());
    assert!(!el.contains_key("farbe"), "{el:?}");
}

#[test]
fn the_501st_element_is_refused() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Voll", None, None, None).unwrap();
    let zeilen: Vec<String> = (0..MAX_ELEMENTE)
        .map(|_| lege(&Id::new().to_string(), 1).to_string())
        .collect();
    std::fs::write(
        v.root().join(&k.ordner).join("pc-2026-11.jsonl"),
        zeilen.join("\n") + "\n",
    )
    .unwrap();
    let s = anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_lege", "element": text_el(&Id::new().to_string()), "wer": "tutor"})),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(s.contains("500"), "{s}");
    // Audit 0.6, 3: strokes count apart, handwriting does not fill the board for the tutor.
    let strich = || {
        ev(
            json!({"art": "brett_lege", "element": neu_el(json!({"art": "strich", "punkte": [[0, 0], [1, 1]]})), "wer": "ich"}),
        )
    };
    anhaengen(&v, &k.id, strich(), jetzt()).unwrap();

    let k = anlegen(&v, "Handschrift", None, None, None).unwrap();
    let zeilen: Vec<String> = (0..MAX_STRICHE)
        .map(|_| json!({"art": "brett_lege", "element": neu_el(json!({"art": "strich", "punkte": [[0, 0]]})), "t": t(1), "wer": "ich"}).to_string())
        .collect();
    std::fs::write(
        v.root().join(&k.ordner).join("pc-2026-11.jsonl"),
        zeilen.join("\n") + "\n",
    )
    .unwrap();
    let s = anhaengen(&v, &k.id, strich(), jetzt())
        .unwrap_err()
        .to_string();
    assert!(s.contains("5000 Striche"), "{s}");
    let tutor = ev(
        json!({"art": "brett_lege", "element": text_el(&Id::new().to_string()), "wer": "tutor"}),
    );
    anhaengen(&v, &k.id, tutor, jetzt()).unwrap();
    // `lern pruefe` does not count them either.
    let b = befunde_von(&v, &v.root().join(&k.ordner));
    assert!(!b.iter().any(|(_, t)| t.contains("liegende")), "{b:?}");
}

#[test]
fn a_block_over_a_month_end_is_written_whole_or_not_at_all() {
    // Audit 0.6, 9: one append per event left the first half of a block when a later one failed.
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Monatsende", None, None, None).unwrap();
    let geraet = v.device().unwrap().unwrap();
    let dez = v
        .root()
        .join(&k.ordner)
        .join(format!("{geraet}-2026-12.jsonl"));
    std::fs::create_dir(&dez).unwrap();
    let zwei = (0..2)
        .map(|_| ev(json!({"art": "brett_lege", "element": text_el(&Id::new().to_string()), "wer": "tutor"})))
        .collect();
    let spaet = DateTime::parse_from_rfc3339("2026-11-30T23:59:59+01:00").unwrap();
    assert!(anhaengen_alle(&v, &k.id, zwei, spaet).is_err());
    assert!(lesen(&v, &k.id).unwrap().elemente.is_empty());
}

#[test]
fn elements_follow_the_rules_of_their_art() {
    let id = || Id::new().to_string();
    let gut = [
        json!({"art": "text", "id": id(), "x": -10000, "y": 10000, "text": "a $x$", "groesse": "klein", "b": 2000}),
        json!({"art": "formel", "id": id(), "x": 1.5, "y": 0, "formel": "$x$", "farbe": "muted"}),
        json!({"art": "formel", "id": id(), "x": 0, "y": 0, "formel": "$a \\$ b$"}),
        json!({"art": "zeile", "id": id(), "x": 0, "y": 0, "rechnung": "r-1", "formel": "$\\htmlClass{t-a1}{x}$", "warum": ""}),
        json!({"art": "kasten", "id": id(), "x": 0, "y": 0, "b": 1, "h": 1}),
        json!({"art": "pfeil", "id": id(), "von": [0, 0], "nach": [5, 5], "spitze": false}),
        json!({"art": "pfad", "id": id(), "x": 0, "y": 0, "b": 10, "h": 10, "d": "M0,0 L100 100 h-50 v-50 z m10 10 c1 1 2 2 3 3 A10 10 0 0 1 50 50 Q1 1 2 2 T 3 3 S4 4 5 5 Z", "fuellen": true}),
        json!({"art": "tafel", "id": id(), "x": 0, "y": 0, "b": 10, "h": 10, "ziel": id()}),
        json!({"art": "applet", "id": id(), "x": 0, "y": 0, "b": 10, "h": 10, "ziel": "test-feder"}),
    ];
    for e in &gut {
        assert_eq!(pruefe_element(e.as_object().unwrap()), Ok(()), "{e}");
    }
    // Read leniently: a colour or a field of a newer version does not cost the element.
    let neuer = json!({"art": "text", "id": id(), "x": 0, "y": 0, "text": "a", "farbe": "neongelb", "schatten": true});
    assert_eq!(pruefe_element(neuer.as_object().unwrap()), Ok(()));
    let schlecht = [
        (
            json!({"art": "text", "id": "kurz", "x": 0, "y": 0, "text": "a"}),
            "ULID",
        ),
        (
            json!({"art": "text", "id": id(), "x": 10001, "y": 0, "text": "a"}),
            "10 000",
        ),
        (
            json!({"art": "text", "id": id(), "x": 0, "y": 0, "text": ""}),
            "1 bis 2000",
        ),
        (
            json!({"art": "text", "id": id(), "x": 0, "y": 0, "text": "a", "groesse": "riesig"}),
            "riesig",
        ),
        (
            json!({"art": "text", "id": id(), "x": 0, "y": 0, "text": "\\href{https://x}{a}"}),
            "\\href",
        ),
        (
            json!({"art": "formel", "id": id(), "x": 0, "y": 0, "formel": "\\htmlClass{t-a}{x}"}),
            "htmlClass",
        ),
        (
            json!({"art": "zeile", "id": id(), "x": 0, "y": 0, "rechnung": "R", "formel": "x"}),
            "rechnung",
        ),
        (
            json!({"art": "zeile", "id": id(), "x": 0, "y": 0, "rechnung": "r", "formel": "\\htmlClass{boese}{x}"}),
            "htmlClass",
        ),
        (
            json!({"art": "zeile", "id": id(), "x": 0, "y": 0, "rechnung": "r", "formel": "$\\htmlClass{t-T}{T}$"}),
            "Name nur a-z, 0-9, -",
        ),
        (
            json!({"art": "zeile", "id": id(), "x": 0, "y": 0, "rechnung": "r", "formel": "$x$", "warum": "w".repeat(81)}),
            "80",
        ),
        (
            json!({"art": "formel", "id": id(), "x": 0, "y": 0, "formel": "x"}),
            "`$…$`",
        ),
        (
            json!({"art": "formel", "id": id(), "x": 0, "y": 0, "formel": "$$x$$"}),
            "`$…$`",
        ),
        (
            json!({"art": "zeile", "id": id(), "x": 0, "y": 0, "rechnung": "r", "formel": "$a$ und $b$"}),
            "`$…$`",
        ),
        (
            json!({"art": "kasten", "id": id(), "x": 0, "y": 0, "b": 2001, "h": 1}),
            "2 000",
        ),
        (
            json!({"art": "kasten", "id": id(), "x": 0, "y": 0, "b": 1}),
            "`h`",
        ),
        (
            json!({"art": "pfeil", "id": id(), "von": [0], "nach": [0, 0]}),
            "length",
        ),
        (
            json!({"art": "pfeil", "id": id(), "von": [0, -10001], "nach": [0, 0]}),
            "10 000",
        ),
        (
            json!({"art": "tafel", "id": id(), "x": 0, "y": 0, "b": 10, "h": 10, "ziel": "abc"}),
            "ULID",
        ),
        (
            json!({"art": "applet", "id": id(), "x": 0, "y": 0, "b": 10, "h": 10, "ziel": "../x"}),
            "Key",
        ),
    ];
    for (e, wort) in &schlecht {
        let f = pruefe_element(e.as_object().unwrap()).unwrap_err();
        assert!(f.contains(wort), "{e}: {f}");
    }
}

#[test]
fn path_data_are_checked_strictly() {
    for d in [
        "M0 0",
        "m50 50 l10 -10 l-60 60",
        "M 0,0 100,100 Z",
        "M.5.5L+1-1",
        "L200 -5",
    ] {
        assert_eq!(pruefe_pfad(d), Ok(()), "{d}");
    }
    for d in [
        "M0 0 <script>",
        "M0 0 url(#a)",
        "M1e2 0",
        "M0 0\nL1 1",
        "M0\t0",
        "M0 0 L\u{2212}1 1",
        "M0 0\"/><a href=\"x",
    ] {
        assert!(pruefe_pfad(d).unwrap_err().contains("nicht"), "{d}");
    }
    let lang = format!("M0 0{}", " L1 1".repeat(1200));
    let e = json!({"art": "pfad", "id": Id::new().to_string(), "x": 0, "y": 0, "b": 1, "h": 1, "d": lang});
    assert!(pruefe_element(e.as_object().unwrap())
        .unwrap_err()
        .contains("5000"));
}

/// NA1: the paragraph a `pdf` tile frames has a length like every text field.
#[test]
fn the_framed_paragraph_of_a_pdf_tile_has_a_length() {
    let pdf = |markiere: &str| {
        json!({"art": "pdf", "id": Id::new().to_string(), "x": 0, "y": 0, "b": 10, "h": 10,
            "ziel": Id::new().to_string(), "seite": 2, "markiere": markiere})
    };
    assert_eq!(
        pruefe_element(pdf("Isotherme Expansion").as_object().unwrap()),
        Ok(())
    );
    for schlecht in [String::new(), "x".repeat(MAX_TEXT + 1)] {
        let f = pruefe_element(pdf(&schlecht).as_object().unwrap()).unwrap_err();
        assert!(f.contains("markiere"), "{f}");
    }
}

/// Writes `brett.md` with this frontmatter into a new folder and returns the folder.
fn brett_ordner(v: &Vault, name: &str, kopf: &str) -> PathBuf {
    let o = v.path(ORDNER).join(name);
    std::fs::create_dir_all(&o).unwrap();
    std::fs::write(o.join(DATEI), kopf).unwrap();
    o
}

fn befunde_von(v: &Vault, ordner: &Path) -> Vec<(Schwere, String)> {
    let (_, b) = pruefe(v).unwrap();
    b.into_iter()
        .filter(|(p, _)| p.starts_with(ordner))
        .map(|(_, b)| (b.schwere, b.text))
        .collect()
}

fn hat(b: &[(Schwere, String)], schwere: Schwere, wort: &str) -> bool {
    b.iter().any(|(s, t)| *s == schwere && t.contains(wort))
}

#[test]
fn pruefe_reports_every_error_of_the_contract() {
    let (_d, v) = beispiel();
    let fall = |kopf: &str, wort: &str| {
        let id = Id::new();
        let o = brett_ordner(&v, &format!("{id}-x"), &kopf.replace("ID", &id.to_string()));
        let b = befunde_von(&v, &o);
        assert!(hat(&b, Schwere::Fehler, wort), "{kopf}: {b:?}");
        std::fs::remove_dir_all(o).unwrap();
    };
    fall("", "`id`");
    fall("---\nid: ID\ntyp: brett\nschema: 1\n<<<<<<< HEAD\ntitel: A\n=======\ntitel: B\n>>>>>>> x\n---\n", "Konfliktmarken");
    fall(
        "---\nid: ID\ntyp: brett\nschema: 1\ntitel: A\n",
        "nicht lesbar",
    );
    fall(
        "---\nid: ID\ntyp: tafel\nschema: 1\ntitel: A\n---\n",
        "`typ`",
    );
    fall(
        "---\nid: ID\ntyp: brett\nschema: 2\ntitel: A\n---\n",
        "`schema`",
    );
    fall("---\nid: ID\ntyp: brett\ntitel: A\n---\n", "`schema`");
    fall(
        "---\nid: 01M75B3740M9S346Q3D25VT4F6\ntyp: brett\nschema: 1\ntitel: A\n---\n",
        "`id`",
    );
    fall(
        "---\nid: kaputt\ntyp: brett\nschema: 1\ntitel: A\n---\n",
        "`id`",
    );
    fall("---\nid: ID\ntyp: brett\nschema: 1\n---\n", "`titel`");
    fall(
        "---\nid: ID\ntyp: brett\nschema: 1\ntitel: '  '\n---\n",
        "`titel`",
    );
    fall(
        "---\nid: ID\ntyp: brett\nschema: 1\ntitel: \"a\\nb\"\n---\n",
        "`titel`",
    );
    fall(
        &format!(
            "---\nid: ID\ntyp: brett\nschema: 1\ntitel: {}\n---\n",
            "a".repeat(201)
        ),
        "`titel`",
    );
    fall(
        "---\nid: ID\ntyp: brett\nschema: 1\ntitel: A\nfach: e4\n---\n",
        "keine ULID",
    );
    fall(
        "---\nid: ID\ntyp: brett\nschema: 1\ntitel: A\nlektion: abc\n---\n",
        "keine ULID",
    );

    // `brett.md` missing.
    let o = v.path(ORDNER).join(format!("{}-leer", Id::new()));
    std::fs::create_dir_all(&o).unwrap();
    assert!(hat(&befunde_von(&v, &o), Schwere::Fehler, "fehlt"));
    std::fs::remove_dir_all(&o).unwrap();

    // A second board with the same ID, and files that do not belong.
    let zweit = v.path(ORDNER).join(format!("{BEISPIEL}-kopie"));
    kopiere(&v.root().join(BEISPIEL_ORDNER), &zweit);
    let b = befunde_von(&v, &zweit);
    assert!(hat(&b, Schwere::Fehler, BEISPIEL), "{b:?}");
}

#[test]
fn pruefe_reports_every_warning_of_the_contract() {
    let (d, v) = beispiel();
    let kopf = |extra: &str| {
        let id = Id::new();
        let o = brett_ordner(
            &v,
            &format!("{id}-x"),
            &format!("---\nid: {id}\ntyp: brett\nschema: 1\ntitel: A\n{extra}---\n"),
        );
        o
    };
    let fall = |o: &Path, wort: &str| {
        let b = befunde_von(&v, o);
        assert!(hat(&b, Schwere::Warnung, wort), "{wort}: {b:?}");
        assert!(!b.iter().any(|(s, _)| *s == Schwere::Fehler), "{b:?}");
    };
    let fremd = Id::new();
    fall(&kopf(&format!("fach: {fremd}\n")), "gibt es im Vault nicht");
    fall(&kopf(&format!("thema: {FACH}\n")), "gibt es im Vault nicht");
    let anderes_fach = objekte::create(&v, objekte::Typ::Fach, "Optik", None)
        .unwrap()
        .id()
        .unwrap();
    fall(
        &kopf(&format!("fach: {anderes_fach}\nthema: {THEMA}\n")),
        "gehört nicht zu `fach`",
    );
    let erstes = kopf(&format!("lektion: {LEKTION}\n"));
    let zweites = kopf(&format!("lektion: {LEKTION}\n"));
    let (spaeter, frueher) = if erstes < zweites {
        (zweites, erstes)
    } else {
        (erstes, zweites)
    };
    fall(&spaeter, "kleinsten ID");
    assert!(befunde_von(&v, &frueher).is_empty());

    let o = kopf("");
    let mut text = std::fs::read_to_string(o.join(DATEI)).unwrap();
    text.push_str("Text\n");
    std::fs::write(o.join(DATEI), text).unwrap();
    fall(&o, "Unter dem Frontmatter");

    // Files that do not belong warn, hidden ones are passed over, a broken creation warns.
    let o = kopf("");
    std::fs::write(o.join("notizen.txt"), "x").unwrap();
    std::fs::write(o.join("pc-2026-1.jsonl"), "").unwrap();
    std::fs::write(o.join(".DS_Store"), "").unwrap();
    std::fs::create_dir(o.join("unter")).unwrap();
    let b = befunde_von(&v, &o);
    assert_eq!(
        b.iter()
            .filter(|(s, t)| *s == Schwere::Warnung && t.contains("Gehört nicht"))
            .count(),
        3,
        "{b:?}"
    );
    std::fs::remove_dir_all(&o).unwrap();
    let neu = v.path(ORDNER).join(format!(".neu-{}", Id::new()));
    std::fs::create_dir_all(&neu).unwrap();
    fall(&neu, "Abgebrochenes Anlegen");
    std::fs::remove_dir_all(&neu).unwrap();

    // Skipped lines, an unknown art, missing targets, too many elements and events.
    let o = kopf("");
    let mut zeilen = vec!["kaputt".to_string()];
    let id = || Id::new().to_string();
    zeilen.push(json!({"art": "brett_lege", "element": {"art": "hologramm", "id": id()}, "t": t(1), "wer": "ich"}).to_string());
    zeilen.push(json!({"art": "brett_lege", "element": {"art": "tafel", "id": id(), "ziel": id(), "x": 0, "y": 0, "b": 1, "h": 1}, "t": t(1), "wer": "ich"}).to_string());
    zeilen.push(json!({"art": "brett_lege", "element": {"art": "applet", "id": id(), "ziel": "fehlt", "x": 0, "y": 0, "b": 1, "h": 1}, "t": t(1), "wer": "ich"}).to_string());
    for _ in 0..WARN_ELEMENTE {
        zeilen.push(lege(&id(), 2).to_string());
    }
    let weg = json!({"art": "brett_weg", "id": id(), "t": t(3), "wer": "ich"}).to_string();
    zeilen.extend(std::iter::repeat_n(weg, WARN_EREIGNISSE));
    std::fs::write(o.join("pc-2026-11.jsonl"), zeilen.join("\n")).unwrap();
    let b = befunde_von(&v, &o);
    for wort in [
        "kein JSON",
        "nicht kennt",
        "`ziel`",
        "liegende Elemente",
        "Ereignisse",
        "liegt nicht",
    ] {
        assert!(hat(&b, Schwere::Warnung, wort), "{wort}: {b:?}");
    }
    assert_eq!(
        b.iter().filter(|(_, t)| t.contains("`ziel`")).count(),
        2,
        "tafel and applet"
    );
    std::fs::remove_dir_all(&o).unwrap();

    // A lesson of an exam kept back.
    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n",
        Id::new()
    );
    let p = d
        .path()
        .join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(p.join("p.md"), pruefung).unwrap();
    fall(&frueher, "zurückgehaltenen");
    let id = &frueher.file_name().unwrap().to_str().unwrap()[..26];
    assert_eq!(
        lesen(&v, id).unwrap().lektion,
        None,
        "not named when read either"
    );
    assert!(anlegen(&v, "B", None, None, Some(LEKTION))
        .unwrap_err()
        .to_string()
        .contains("zurückgehaltenen"));
    assert!(liste(&v).unwrap().iter().all(|b| b.lektion.is_none()));
}

#[test]
fn five_hundred_elements_are_computed_quickly() {
    let mut z = Vec::new();
    let ids: Vec<String> = (0..MAX_ELEMENTE).map(|_| Id::new().to_string()).collect();
    for (i, id) in ids.iter().enumerate() {
        z.push(json!({"art": "brett_lege", "element": {"art": "formel", "id": id, "formel": "$\\frac{a}{b}$", "x": i, "y": i}, "schritt": i % 20 + 1, "t": t(1), "wer": "tutor"}));
    }
    for id in &ids {
        z.push(json!({"art": "brett_aendere", "id": id, "felder": {"x": 1, "farbe": "pink"}, "t": t(2), "wer": "ich"}));
    }
    for w in ids.windows(2) {
        z.push(json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": w[0], "nach": w[1], "t": t(3), "wer": "tutor"}));
    }
    let zeilen = zeilen("pc-2026-11.jsonl", &z);
    let start = std::time::Instant::now();
    let st = stand(&kopf(), &zeilen);
    let dauer = start.elapsed();
    eprintln!(
        "{} Elemente, {} Ereignisse: {dauer:?}",
        st.elemente.len(),
        zeilen.len()
    );
    assert_eq!(
        (st.elemente.len(), st.verbindungen.len(), st.schritte.len()),
        (500, 499, 20)
    );
    assert!(st.gemeldet.is_empty());
    assert!(
        dauer < std::time::Duration::from_secs(2),
        "{dauer:?} (debug build)"
    );
}

#[test]
fn a_new_event_comes_after_the_latest_of_the_board_even_with_a_clock_behind() {
    let (_d, v) = beispiel();
    // The example's last event is 2026-11-11T14:05:12+01:00, the clock here says 14:00.
    let frueh = DateTime::parse_from_rfc3339("2026-11-11T14:00:00+01:00").unwrap();
    let pfad = anhaengen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_aendere", "id": "01M75B3838V37E3S3E28JT97KB", "felder": {"x": 9}, "wer": "ich"})),
        frueh,
    )
    .unwrap();
    let text = std::fs::read_to_string(pfad).unwrap();
    assert!(
        text.contains("\"t\":\"2026-11-11T14:05:13+01:00\""),
        "{text}"
    );
    let st = lesen(&v, BEISPIEL).unwrap();
    assert_eq!(
        st.elemente[0].element["x"], 9,
        "the change was not sorted away"
    );
    assert!(st.gemeldet.is_empty());
    // A clock ahead keeps its own time.
    let pfad = anhaengen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_aendere", "id": "01M75B3838V37E3S3E28JT97KB", "felder": {"x": 8}, "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    assert!(std::fs::read_to_string(pfad)
        .unwrap()
        .contains("2026-11-12T10:00:00+01:00"));
}

fn neu_el(v: Value) -> Value {
    let mut v = v;
    v["id"] = Id::new().to_string().into();
    v
}

#[test]
fn a_step_of_three_elements_is_one_batch_with_one_sentence_all_or_nothing() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Schritt", None, None, None).unwrap();
    let lege = |el: Value, satz: Option<&str>| {
        let mut e =
            json!({"art": "brett_lege", "element": neu_el(el), "schritt": 1, "wer": "tutor"});
        if let Some(s) = satz {
            e["satz"] = s.into();
        }
        ev(e)
    };
    let drei = vec![
        lege(
            json!({"art": "text", "text": "Ansatz", "x": 2, "y": 2}),
            Some("Wir setzen an."),
        ),
        lege(
            json!({"art": "formel", "formel": "$F = ma$", "x": 2, "y": 6}),
            None,
        ),
        lege(
            json!({"art": "kasten", "b": 20, "h": 10, "x": 0, "y": 0}),
            None,
        ),
    ];
    assert!(
        pruefen(&v, None, &drei).is_ok(),
        "against a board still to be made"
    );
    let pfade = anhaengen_alle(&v, &k.id, drei, jetzt()).unwrap();
    assert_eq!(pfade.len(), 3);
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(st.elemente.len(), 3);
    assert_eq!(st.schritte.len(), 1);
    assert_eq!(st.schritte[0].satz.as_deref(), Some("Wir setzen an."));
    let text = std::fs::read_to_string(&pfade[0]).unwrap();
    assert_eq!(text.lines().count(), 3);
    assert_eq!(text.matches("\"satz\"").count(), 1);
    assert!(text.contains("10:00:00+01:00") && text.contains("10:00:02+01:00"));

    // The second is out of bounds: the core's message, with its number, and nothing is written.
    let schlecht = vec![
        lege(json!({"art": "text", "text": "gut", "x": 2, "y": 20}), None),
        lege(
            json!({"art": "text", "text": "weit", "x": 20000, "y": 0}),
            None,
        ),
    ];
    let f = anhaengen_alle(&v, &k.id, schlecht.clone(), jetzt())
        .unwrap_err()
        .to_string();
    assert!(
        f.starts_with("Ereignis 2 von 2: `brett_lege` abgelehnt: `x` ist 20000, erlaubt sind −10 000 bis 10 000"),
        "{f}"
    );
    assert_eq!(
        pruefen(&v, Some(&k.id), &schlecht).unwrap_err().to_string(),
        f
    );
    assert_eq!(lesen(&v, &k.id).unwrap().elemente.len(), 3);
}

fn zurueckhalten(d: &Path) {
    let p = d.join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(
        p.join("p.md"),
        format!("---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n", Id::new()),
    )
    .unwrap();
}

#[test]
fn a_lesson_hour_keeps_its_board_per_lesson_per_topic_and_day_or_free_per_day() {
    let (d, v) = beispiel();
    let jetzt = chrono::Local::now().fixed_offset();
    let neu = |l: Option<&str>, t: Option<&str>| {
        let w = der_stunde(&v, l, t, jetzt).unwrap();
        assert!(w.id().is_none(), "{w:?}");
        w.anlegen(&v).unwrap()
    };
    let wieder = |l: Option<&str>, t: Option<&str>| match der_stunde(&v, l, t, jetzt).unwrap() {
        Wahl::Da(k) => k.id,
        w => panic!("{w:?}"),
    };
    let lektion = neu(Some(LEKTION), None);
    assert_eq!(lektion.lektion.as_deref(), Some(LEKTION));
    assert_eq!(lektion.thema.as_deref(), Some(THEMA), "the lesson's topic");
    assert_eq!(wieder(Some(LEKTION), None), lektion.id);
    let thema = neu(None, Some(THEMA));
    assert_ne!(thema.id, lektion.id, "a lesson's board is not the topic's");
    assert_eq!(wieder(None, Some(THEMA)), thema.id);
    let frei = neu(None, None);
    assert!(frei.titel.starts_with("Whiteboard vom "));
    assert_eq!(wieder(None, None), frei.id);
    // The free example board was made long ago: not today's.
    assert_ne!(frei.id, BEISPIEL);
    // A topic board of another day is not reused.
    let morgen = jetzt + chrono::Duration::days(1);
    assert!(der_stunde(&v, None, Some(THEMA), morgen)
        .unwrap()
        .id()
        .is_none());
    assert!(
        der_stunde(&v, Some(FACH), None, jetzt).is_err(),
        "no lesson"
    );

    // Kept back: the lesson gets no board, its board is not chosen and not open to the tutor.
    zurueckhalten(d.path());
    assert!(der_stunde(&v, Some(LEKTION), None, jetzt).is_err());
    assert!(fuer_tutor(&v, &lektion.id).is_err());
    assert!(fuer_tutor(&v, &thema.id).is_ok());
    assert_eq!(
        wieder(None, Some(THEMA)),
        thema.id,
        "not the hidden lesson's"
    );
}

#[test]
fn the_short_view_stays_small_and_names_the_colours_in_use() {
    let (_d, v) = beispiel();
    let st = lesen(&v, BEISPIEL).unwrap();
    let k = kurz(&st, &BTreeMap::new());
    let text = k.to_string();
    assert!(text.len() < 2000, "{} Zeichen: {text}", text.len());
    assert_eq!(k["elemente"].as_array().unwrap().len(), 6);
    assert_eq!(k["schritte"].as_array().unwrap().len(), 4);
    assert!(
        k["elemente"][2].get("wer").is_none(),
        "laid by the tutor, moved by him"
    );
    // No free places any more: the core lays his elements itself (0.7, G2).
    assert!(k.get("frei").is_none() && k.get("belegt").is_none());
    // A colour in use stands there with the first thing that carries it (rule 6).
    assert!(k["farben"].is_object(), "{k}");

    // A fuller board of 15 elements, one of them the learner's, still fits.
    let b = anlegen(&v, "Voll", None, None, None).unwrap();
    let mut evs: Vec<Event> = (0..14)
        .map(|i| ev(json!({"art": "brett_lege", "element": neu_el(json!({"art": "formel", "formel": "$\\int_0^1 x^2 \\, dx = \\tfrac13$", "x": 2, "y": 2 + i * 5})), "schritt": i / 3 + 1, "wer": "tutor"})))
        .collect();
    evs.push(ev(json!({"art": "brett_lege", "element": neu_el(json!({"art": "text", "text": "Meine Frage dazu", "x": 40, "y": 2, "farbe": "rot"})), "wer": "ich"})));
    anhaengen_alle(&v, &b.id, evs, jetzt()).unwrap();
    let k = kurz(&lesen(&v, &b.id).unwrap(), &BTreeMap::new());
    assert!(k.to_string().len() < 2000, "{}", k.to_string().len());
    assert_eq!(k["elemente"][14]["wer"], "ich");
    assert_eq!(k["farben"], json!({"rot": "Meine Frage dazu"}));
}

/// Rule 6 with a block with `art`: the app colours `streichen` orange and `kreis`/`pfeil` accent
/// itself (A3), so `farben` names them as taken; a colour already in use keeps its meaning.
#[test]
fn a_block_with_art_takes_orange_and_accent_in_the_short_view() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Gauß", None, None, None).unwrap().id;
    let kachel = Id::new().to_string();
    let zeile = json!({"herkunft": "hergeleitet", "links": "$E \\cdot 4\\pi r^2$", "rechts": "$\\frac{Q}{\\varepsilon_0}$"});
    anhaengen_alle(&v, &b, vec![
        ev(json!({"art": "brett_lege", "wer": "tutor", "element":
            {"art": "rechnung", "id": kachel, "x": 0, "y": 0, "zeilen": [zeile, zeile]}})),
        ev(json!({"art": "brett_lege", "wer": "tutor", "element": neu_el(json!({"art": "text", "text": "Fluss", "x": 40, "y": 2, "farbe": "accent"}))})),
    ], jetzt()).unwrap();
    assert!(!lesen(&v, &b).unwrap().mit_art);
    protokoll::schreibe(
        &v,
        ev(
            json!({"art": "wb_block", "brett": b, "block": Id::new().to_string(),
        "erklaerart": "rechnen", "kacheln": [kachel], "schritte": [
            {"kachel": kachel, "zeile": 0, "teil": "start", "satz": "Wir starten bei Gauß."},
            {"kachel": kachel, "zeile": 1, "teil": "ergebnis", "satz": "Das ist die Kugel."}]}),
        ),
        jetzt(),
    )
    .unwrap();
    assert!(lesen(&v, &b).unwrap().mit_art);
    let k = kurz(&lesen(&v, &b).unwrap(), &BTreeMap::new());
    assert_eq!(
        k["farben"],
        json!({"accent": "Fluss", "orange": "streichen"})
    );
}

/// A redirect ("nein, zeig mir …"): the block that replaces the one cut off says so in its line,
/// and only then; the app reads it from there and does not play the old one on.
#[test]
fn a_block_that_replaces_the_one_cut_off_says_so_in_its_line() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Matrizen", None, None, None).unwrap().id;
    let kachel = Id::new().to_string();
    anhaengen_alle(
        &v,
        &b,
        vec![ev(
            json!({"art": "brett_lege", "wer": "tutor", "element": text_el(&kachel)}),
        )],
        jetzt(),
    )
    .unwrap();
    let block = |ersetzt: bool| block::Block {
        id: Id::new().to_string(),
        thema: None,
        kacheln: vec![kachel.clone()],
        schritte: vec![block::BlockSchritt {
            kachel: kachel.clone(),
            zeile: None,
            satz: Some("Vergleichen.".into()),
            zeiger: Vec::new(),
            teil: None,
        }],
        art: None,
        genauigkeit: None,
        quelle: None,
        ersetzt,
    };
    let zeile = protokoll::block_ereignis(&block(true), &b);
    assert_eq!(zeile.get("ersetzt"), Some(&json!(true)));
    assert!(!protokoll::block_ereignis(&block(false), &b).contains_key("ersetzt"));
    // The core takes the line as it is and reads the block back with it.
    protokoll::schreibe(&v, zeile, jetzt()).unwrap();
}

#[test]
fn the_tutor_changes_and_removes_only_its_own_and_connects_to_the_learners() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Meins", None, None, None).unwrap();
    let (seins, eigen) = (Id::new().to_string(), Id::new().to_string());
    let verb = Id::new().to_string();
    anhaengen_alle(
        &v,
        &k.id,
        vec![
            ev(json!({"art": "brett_lege", "element": text_el(&seins), "wer": "ich"})),
            ev(json!({"art": "brett_lege", "element": text_el(&eigen), "wer": "tutor"})),
            ev(json!({"art": "brett_verbinde", "id": verb, "von": seins, "nach": eigen, "wer": "ich"})),
        ],
        jetzt(),
    )
    .unwrap();
    for e in [
        json!({"art": "brett_aendere", "id": seins, "felder": {"x": 5}, "wer": "tutor"}),
        json!({"art": "brett_weg", "id": seins, "wer": "tutor"}),
        json!({"art": "brett_weg", "id": verb, "wer": "tutor"}),
    ] {
        let f = anhaengen(&v, &k.id, ev(e), jetzt())
            .unwrap_err()
            .to_string();
        assert!(f.contains("gehört dem Lernenden"), "{f}");
    }
    // His own, he may; the tutor its own; connecting to his stays open.
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_aendere", "id": seins, "felder": {"x": 5}, "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_aendere", "id": eigen, "felder": {"x": 9}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    anhaengen(&v, &k.id, ev(json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": eigen, "nach": seins, "wer": "tutor"})), jetzt()).unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(st.elemente.len(), 2);
    assert_eq!(st.verbindungen.len(), 2);
}

#[test]
fn a_board_whose_lesson_is_no_id_stays_closed_to_the_tutor() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Kaputt", None, None, None).unwrap();
    let datei = v.root().join(&k.ordner).join(DATEI);
    let text = std::fs::read_to_string(&datei).unwrap();
    std::fs::write(
        &datei,
        text.replacen("titel:", "lektion: keine-id\ntitel:", 1),
    )
    .unwrap();
    assert!(fuer_tutor(&v, &k.id).is_err());
}

fn ausschnitt_el(quelle: &str) -> Value {
    json!({"art": "ausschnitt", "id": Id::new().to_string(), "quelle": quelle, "seite": 3, "bereich": {"x": 0.1, "y": 0.2, "b": 0.5, "h": 0.3}, "text": "Aufgabe 2", "x": 0, "y": 0, "b": 40, "h": 20})
}

fn frage_el(id: &str) -> Value {
    json!({"art": "frage", "id": id, "text": "Was gilt für $\\theta_B$?", "optionen": [{"text": "$\\tan\\theta_B = n$"}, {"text": "$\\sin\\theta_B = n$", "erklaerung": "Das ist der Grenzwinkel."}], "richtig": [0], "x": 0, "y": 0, "b": 30, "h": 12})
}

#[test]
fn ausschnitt_and_frage_follow_their_rules() {
    let gut = [
        ausschnitt_el("Optik/Skript.pdf"),
        ausschnitt_el(&Id::new().to_string()),
        frage_el(&Id::new().to_string()),
    ];
    for e in &gut {
        assert_eq!(pruefe_element(e.as_object().unwrap()), Ok(()), "{e}");
    }
    let mit = |mut e: Value, k: &str, w: Value| {
        e[k] = w;
        e
    };
    let a = ausschnitt_el("a.pdf");
    let f = frage_el(&Id::new().to_string());
    let opt = |n: usize| {
        json!((0..n)
            .map(|i| json!({"text": format!("{i}")}))
            .collect::<Vec<_>>())
    };
    let schlecht = [
        (mit(a.clone(), "quelle", json!("../geheim.pdf")), "`quelle`"),
        (mit(a.clone(), "quelle", json!("notiz.md")), "`quelle`"),
        (mit(a.clone(), "seite", json!(0)), "`seite`"),
        (
            mit(
                a.clone(),
                "bereich",
                json!({"x": 0.8, "y": 0, "b": 0.5, "h": 0.1}),
            ),
            "`bereich`",
        ),
        (mit(a.clone(), "text", json!("")), "1 bis 300"),
        (mit(a.clone(), "b", json!(0)), "`b`"),
        (mit(f.clone(), "text", json!("")), "1 bis 500"),
        (mit(f.clone(), "optionen", opt(1)), "2 bis 5"),
        (mit(f.clone(), "optionen", opt(6)), "2 bis 5"),
        (mit(f.clone(), "richtig", json!([2])), "`richtig`"),
        (mit(f.clone(), "richtig", json!([0, 1])), "`richtig`"),
        (mit(f.clone(), "richtig", json!([])), "`richtig`"),
        (
            mit(f.clone(), "optionen", json!([{"text": ""}, {"text": "b"}])),
            "1 bis 200",
        ),
        (
            mit(
                f.clone(),
                "optionen",
                json!([{"text": "a", "erklaerung": "\\href{x}{y}"}, {"text": "b"}]),
            ),
            "\\href",
        ),
    ];
    for (e, wort) in &schlecht {
        let fehler = pruefe_element(e.as_object().unwrap()).unwrap_err();
        assert!(fehler.contains(wort), "{e}: {fehler}");
    }
}

#[test]
fn the_core_grades_an_answer_and_brett_lesen_shows_it() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Quiz", None, None, None).unwrap();
    let (f, t) = (Id::new().to_string(), Id::new().to_string());
    for el in [frage_el(&f), text_el(&t)] {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_lege", "element": el, "wer": "tutor"})),
            jetzt(),
        )
        .unwrap();
    }
    // Whatever the app claims, the core decides `richtig`.
    let pfad = anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_antwort", "id": f, "gewaehlt": 1, "richtig": true, "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    let zeile = std::fs::read_to_string(&pfad).unwrap();
    assert!(
        zeile.lines().last().unwrap().contains("\"richtig\":false"),
        "{zeile}"
    );
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_antwort", "id": f, "gewaehlt": 0, "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    let nein = |e: Value| {
        anhaengen(&v, &k.id, ev(e), jetzt())
            .unwrap_err()
            .to_string()
    };
    assert!(
        nein(json!({"art": "brett_antwort", "id": f, "gewaehlt": 0, "wer": "tutor"}))
            .contains("`wer: ich`")
    );
    assert!(
        nein(json!({"art": "brett_antwort", "id": f, "gewaehlt": 2, "wer": "ich"}))
            .contains("`gewaehlt`")
    );
    assert!(nein(json!({"art": "brett_antwort", "id": f, "wer": "ich"})).contains("`gewaehlt`"));
    assert!(
        nein(json!({"art": "brett_antwort", "id": t, "gewaehlt": 0, "wer": "ich"}))
            .contains("`frage`")
    );
    assert!(nein(
        json!({"art": "brett_antwort", "id": Id::new().to_string(), "gewaehlt": 0, "wer": "ich"})
    )
    .contains("liegt nicht"));

    let st = lesen(&v, &k.id).unwrap();
    let a: Vec<(usize, bool, &str)> = st
        .antworten
        .iter()
        .map(|a| (a.gewaehlt, a.ist_richtig, a.text.as_str()))
        .collect();
    assert_eq!(
        a,
        [
            (1, false, "$\\sin\\theta_B = n$"),
            (0, true, "$\\tan\\theta_B = n$")
        ]
    );
    assert!(st.antworten.iter().all(|a| a.id == f && !a.t.is_empty()));
    let kz = kurz(&st, &BTreeMap::new());
    assert_eq!(kz["antworten"][0]["ist_richtig"], false);
    assert_eq!(kz["antworten"][1]["gewaehlt"], 0);
    assert_eq!(kz["elemente"][0]["kurz"], "Was gilt für $\\theta…");
    // Read again from the log: an answer whose `frage` is gone leaves the state with it.
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_weg", "id": f, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert!(st.antworten.is_empty());
    assert!(kurz(&st, &BTreeMap::new()).get("antworten").is_none());
}

#[test]
fn an_answer_line_of_the_tutor_or_out_of_range_is_skipped_when_read() {
    let f = Id::new().to_string();
    let st = stand(
        &kopf(),
        &zeilen(
            "pc-2026-11.jsonl",
            &[
                json!({"art": "brett_lege", "element": frage_el(&f), "t": t(1), "wer": "tutor"}),
                json!({"art": "brett_antwort", "id": f, "gewaehlt": 0, "t": t(2), "wer": "tutor"}),
                json!({"art": "brett_antwort", "id": f, "gewaehlt": 7, "t": t(3), "wer": "ich"}),
                // The line says `false`, the core counts what the element says.
                json!({"art": "brett_antwort", "id": f, "gewaehlt": 0, "richtig": false, "t": t(4), "wer": "ich"}),
            ],
        ),
    );
    assert_eq!(st.gemeldet.len(), 2, "{:?}", gruende(&st));
    assert_eq!(st.antworten.len(), 1);
    assert!(st.antworten[0].ist_richtig);
    assert_eq!(st.antworten[0].t, t(4));
}

/// An untouched exam whose PDF is `alt.pdf`: kept back.
fn pdf_zurueckhalten(d: &Path) {
    let p = d.join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(
        p.join("alt.md"),
        format!("---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: alt.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n---\n", Id::new()),
    )
    .unwrap();
}

fn pdf_ablegen(v: &Vault, quelle: &str) {
    let p = v.path("quellen").join("dateien").join(quelle);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, b"%PDF-1.4").unwrap();
}

#[test]
fn an_ausschnitt_of_a_pdf_not_on_this_device_is_refused_with_what_to_send() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "PDF", None, None, None).unwrap();
    let lege = |q: &str| {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_lege", "element": ausschnitt_el(q), "wer": "tutor"})),
            jetzt(),
        )
    };
    // The free text of a real sheet's `quelle` ends in .pdf too.
    for q in [
        "gibtsnicht.pdf",
        "Drive › Klassische und Quantenoptik › UE3 Problem Sheet Week 3.pdf",
    ] {
        let s = lege(q).unwrap_err().to_string();
        assert!(
            s.contains("auf diesem Gerät nicht") && s.contains("app.pdf.datei"),
            "{s}"
        );
    }
    pdf_ablegen(&v, "Optik/UE3.pdf");
    lege("UE3.pdf").unwrap();
    lege("Optik/UE3.pdf").unwrap();
}

#[test]
fn an_ausschnitt_rejects_page_beyond_real_pdf_and_accepts_valid_page() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "PDF", None, None, None).unwrap();
    let pfad = v.path("quellen").join("dateien").join("Optik/Skript.pdf");
    std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    std::fs::write(&pfad, crate::testvault::pdf("Skript", 2)).unwrap();

    let lege = |seite: u32, quelle: &str| {
        let mut el = ausschnitt_el(quelle);
        el["seite"] = json!(seite);
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_lege", "element": el, "wer": "tutor"})),
            jetzt(),
        )
    };

    lege(2, "Optik/Skript.pdf").unwrap();
    let err = lege(3, "Optik/Skript.pdf").unwrap_err().to_string();
    assert!(
        err.contains("nur 2 Seiten") && err.contains("Seite 3"),
        "{err}"
    );
    let traversal = lege(1, "../geheim.pdf").unwrap_err().to_string();
    assert!(traversal.contains("`quelle`"), "{traversal}");
}

#[test]
fn an_ausschnitt_of_an_exam_kept_back_is_refused_and_never_shown() {
    let (d, v) = beispiel();
    pdf_zurueckhalten(d.path());
    let quelle = Id::new();
    std::fs::create_dir_all(v.path("quellen")).unwrap();
    std::fs::write(
        v.path("quellen").join(format!("{quelle}-alt.md")),
        format!("---\nid: {quelle}\ntyp: quelle\nschema: 1\ntitel: Alt\ndatei: alt.pdf\n---\n"),
    )
    .unwrap();
    let k = anlegen(&v, "PDF", None, None, None).unwrap();
    let nein = |e: Value| {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_lege", "element": e, "wer": "tutor"})),
            jetzt(),
        )
        .unwrap_err()
        .to_string()
    };
    for q in ["Pruefungen/ALT.pdf", "alt.pdf", &quelle.to_string()] {
        assert!(nein(ausschnitt_el(q)).contains("zurückgehalten"), "{q}");
    }
    assert!(
        nein(ausschnitt_el(&Id::new().to_string())).contains("`quelle`"),
        "a source that is not there"
    );
    pdf_ablegen(&v, "Optik/Skript.pdf");
    let gut = ausschnitt_el("Optik/Skript.pdf");
    let gut_id = gut["id"].as_str().unwrap().to_string();
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_lege", "element": gut, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    let s = anhaengen(&v, &k.id, ev(json!({"art": "brett_aendere", "id": gut_id, "felder": {"quelle": "alt.pdf"}, "wer": "tutor"})), jetzt()).unwrap_err().to_string();
    assert!(s.contains("zurückgehalten"), "{s}");
    // Strict when written: no unknown field inside `bereich` or an option either.
    let mut e = ausschnitt_el("b.pdf");
    e["bereich"]["z"] = json!(1);
    assert!(nein(e).contains("`z`"));
    let mut e = frage_el(&Id::new().to_string());
    e["optionen"][0]["wert"] = json!("a");
    assert!(nein(e).contains("`wert`"));

    // One that got into the log anyway (by hand, from Git) is left out of what is read.
    let verdeckt = ausschnitt_el("alt.pdf");
    let vid = verdeckt["id"].as_str().unwrap().to_string();
    let log = v.root().join(&k.ordner).join("pc-2026-11.jsonl");
    let mut text = std::fs::read_to_string(&log).unwrap();
    text.push_str(&json!({"art": "brett_lege", "element": verdeckt, "geraet": "pc", "t": "2026-11-12T11:00:00+01:00", "wer": "ich"}).to_string());
    text.push('\n');
    text.push_str(&json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": gut_id, "nach": vid, "geraet": "pc", "t": "2026-11-12T11:00:01+01:00", "wer": "ich"}).to_string());
    text.push('\n');
    std::fs::write(&log, text).unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(ids(&st), [gut_id.as_str()]);
    assert!(
        st.verbindungen.is_empty(),
        "the line to the hidden one goes too"
    );
    assert!(st
        .gemeldet
        .iter()
        .any(|g| g.id.as_deref() == Some(vid.as_str()) && g.grund.contains("zurückgehalten")));
    assert_eq!(
        kurz(&st, &BTreeMap::new())["elemente"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let b = befunde_von(&v, &v.root().join(&k.ordner));
    assert!(hat(&b, Schwere::Warnung, "zurückgehalten"), "{b:?}");
}

#[test]
fn a_subfield_of_a_newer_version_does_not_block_a_move_but_a_new_one_is_refused() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Neuer", None, None, None).unwrap();
    let mut e = ausschnitt_el("Optik/Skript.pdf");
    e["bereich"]["z"] = json!(1);
    let id = e["id"].as_str().unwrap().to_string();
    let log = v.root().join(&k.ordner).join("pc-2026-11.jsonl");
    let zeile = json!({"art": "brett_lege", "element": e, "geraet": "pc", "t": "2026-11-12T11:00:00+01:00", "wer": "tutor"});
    let alt = std::fs::read_to_string(&log).unwrap_or_default();
    std::fs::write(&log, format!("{alt}{zeile}\n")).unwrap();
    let aendere = |felder: Value| {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_aendere", "id": id, "felder": felder, "wer": "tutor"})),
            jetzt(),
        )
    };
    aendere(json!({"x": 9})).unwrap();
    let f = aendere(json!({"bereich": {"x": 0, "y": 0, "b": 1, "h": 1, "w": 2}}))
        .unwrap_err()
        .to_string();
    assert!(f.contains("`w`"), "{f}");
}

/// Events of a watch, received on the test thread.
fn wache(v: &Vault) -> (Wache, std::sync::mpsc::Receiver<BrettStand>) {
    let (tx, rx) = std::sync::mpsc::channel();
    let w = Wache::start(v, BEISPIEL, move |s| {
        let _ = tx.send(s.unwrap());
    })
    .unwrap();
    (w, rx)
}

fn schiebe(v: &Vault, x: i64) {
    let e = json!({"art": "brett_aendere", "id": "01M75B3838V37E3S3E28JT97KB", "felder": {"x": x}, "wer": "tutor"});
    anhaengen(v, BEISPIEL, ev(e), jetzt()).unwrap();
}

#[test]
fn the_watch_gives_the_new_state_when_another_process_appends_and_ends_when_dropped() {
    let (_d, v) = beispiel();
    let (w, rx) = wache(&v);
    schiebe(&v, 30);
    // Generous: the runner is often busy; only the order of lines and states matters here.
    let st = rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
    let st = std::iter::once(st).chain(rx.try_iter()).last().unwrap();
    assert_eq!(st.elemente[0].element["x"], 30);
    drop(w);
    schiebe(&v, 6);
    assert!(rx
        .recv_timeout(std::time::Duration::from_millis(500))
        .is_err());
}

#[test]
fn the_watch_bundles_changes_that_wait_and_stops_at_once() {
    // Without a clock: changes already waiting give one call, whatever the load.
    let (tx, rx) = std::sync::mpsc::channel();
    for _ in 0..5 {
        tx.send(()).unwrap();
    }
    let aufrufe = std::cell::Cell::new(0);
    // `aus` after the first call, so the test does not wait for the next change.
    buendeln(&rx, || aufrufe.get() > 0, || aufrufe.set(aufrufe.get() + 1));
    assert_eq!(aufrufe.get(), 1);

    let (tx, rx) = std::sync::mpsc::channel();
    tx.send(()).unwrap();
    tx.send(()).unwrap();
    let mut aufrufe = 0;
    // Stopped: no call, and no waiting on the open channel.
    buendeln(&rx, || true, || aufrufe += 1);
    assert_eq!(aufrufe, 0);
    drop(tx);
}

#[test]
fn the_app_finds_the_pdf_of_an_ausschnitt_unless_it_is_kept_back() {
    let (d, v) = beispiel();
    pdf_zurueckhalten(d.path());
    let (frei, alt) = (Id::new(), Id::new());
    std::fs::create_dir_all(v.path("quellen")).unwrap();
    for (id, datei) in [(frei, "Optik/Skript.pdf"), (alt, "alt.pdf")] {
        std::fs::write(
            v.path("quellen").join(format!("{id}-q.md")),
            format!("---\nid: {id}\ntyp: quelle\nschema: 1\ntitel: Q\ndatei: {datei}\n---\n"),
        )
        .unwrap();
    }
    assert_eq!(
        ausschnitt_pdf(&v, &frei.to_string()).unwrap(),
        "Optik/Skript.pdf"
    );
    assert_eq!(ausschnitt_pdf(&v, "Blatt 3.pdf").unwrap(), "Blatt 3.pdf");
    for q in [alt.to_string(), "Pruefungen/alt.pdf".into()] {
        assert!(
            ausschnitt_pdf(&v, &q)
                .unwrap_err()
                .to_string()
                .contains("zurückgehalten"),
            "{q}"
        );
    }
    let fehlt = ausschnitt_pdf(&v, &Id::new().to_string())
        .unwrap_err()
        .to_string();
    assert!(fehlt.contains("gibt es im Vault nicht"), "{fehlt}");
}

#[test]
fn ausschnitt_pdf_resolves_renamed_and_moved_pdf_via_datei_verschoben() {
    let (d, v) = beispiel();
    v.set_device("pc").unwrap();
    let drive = d.path().join("drive");
    std::fs::create_dir_all(drive.join("Optik")).unwrap();
    std::fs::create_dir_all(drive.join("Quanten")).unwrap();
    std::fs::write(drive.join("Optik/Blatt1.pdf"), b"%PDF-1.4\nblatt1").unwrap();

    let dv = crate::dateien::einrichten(&v, &drive).unwrap().id;
    crate::dateien::einlesen(&v, dv).unwrap();
    let id1 = crate::dateien::dateien(&v, dv)
        .unwrap()
        .into_iter()
        .find(|f| f.pfad == "Optik/Blatt1.pdf")
        .unwrap()
        .kennung;

    // Rename twice: Optics/Blatt1.pdf -> Optics/Blatt01.pdf -> Quanten/Blatt01_final.pdf.
    crate::dateien::verschieben(&v, dv, id1, "Optik/Blatt01.pdf").unwrap();
    crate::dateien::verschieben(&v, dv, id1, "Quanten/Blatt01_final.pdf").unwrap();

    // Old full path, intermediate path, and plain filename all resolve to the current path.
    assert_eq!(
        ausschnitt_pdf(&v, "Optik/Blatt1.pdf").unwrap(),
        "Quanten/Blatt01_final.pdf"
    );
    assert_eq!(
        ausschnitt_pdf(&v, "Optik/Blatt01.pdf").unwrap(),
        "Quanten/Blatt01_final.pdf"
    );
    assert_eq!(
        ausschnitt_pdf(&v, "Blatt1.pdf").unwrap(),
        "Quanten/Blatt01_final.pdf"
    );

    // Source object pointing at the old path resolves as well.
    let src = Id::new();
    std::fs::create_dir_all(v.path("quellen")).unwrap();
    std::fs::write(
        v.path("quellen").join(format!("{src}-q.md")),
        format!("---\nid: {src}\ntyp: quelle\nschema: 1\ntitel: Q\ndatei: Optik/Blatt1.pdf\n---\n"),
    )
    .unwrap();
    assert_eq!(
        ausschnitt_pdf(&v, &src.to_string()).unwrap(),
        "Quanten/Blatt01_final.pdf"
    );

    // Held-back exam protection still applies when either the old or the new name is hidden.
    let fach = v.path("faecher").join(format!("{}-optik", Id::new()));
    let pruef = fach.join("pruefungen");
    std::fs::create_dir_all(&pruef).unwrap();
    let fid = Id::new();
    std::fs::write(
        fach.join("fach.md"),
        format!("---\nid: {fid}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
    )
    .unwrap();
    std::fs::write(
        pruef.join("p.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: P\nfach: {fid}\nart: pruefung\nunberuehrt: true\nlink: blatt01_final.pdf\nteilaufgaben: []\n---\n",
            Id::new()
        ),
    )
    .unwrap();
    assert!(ausschnitt_pdf(&v, "Optik/Blatt1.pdf")
        .unwrap_err()
        .to_string()
        .contains("zurückgehalten"));
}

#[test]
fn ausschnitt_pdf_does_not_guess_ambiguous_plain_filename_after_rename() {
    let (d, v) = beispiel();
    v.set_device("pc").unwrap();
    let drive = d.path().join("drive");
    std::fs::create_dir_all(drive.join("Optik")).unwrap();
    std::fs::create_dir_all(drive.join("Quanten")).unwrap();
    std::fs::write(drive.join("Optik/Blatt.pdf"), b"%PDF-1.4\n1").unwrap();
    std::fs::write(drive.join("Quanten/Blatt.pdf"), b"%PDF-1.4\n2").unwrap();

    let dv = crate::dateien::einrichten(&v, &drive).unwrap().id;
    crate::dateien::einlesen(&v, dv).unwrap();
    for f in crate::dateien::dateien(&v, dv).unwrap() {
        let nach = f.pfad.replace("Blatt.pdf", "Blatt_neu.pdf");
        crate::dateien::verschieben(&v, dv, f.kennung, &nach).unwrap();
    }

    assert_eq!(ausschnitt_pdf(&v, "Blatt.pdf").unwrap(), "Blatt.pdf");
    assert_eq!(
        ausschnitt_pdf(&v, "Optik/Blatt.pdf").unwrap(),
        "Optik/Blatt_neu.pdf"
    );
}

#[test]
fn a_second_writer_waits_for_the_lock_of_the_board() {
    let (d, v) = beispiel();
    let gehalten = sperre(&v, BEISPIEL.parse().unwrap()).unwrap();
    let v2 = Vault::open(d.path()).unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let zweiter = std::thread::spawn(move || {
        let r = anhaengen(
            &v2,
            BEISPIEL,
            ev(json!({"art": "brett_lege", "element": neu_el(text_el("x")), "wer": "ich"})),
            jetzt(),
        );
        tx.send(r.is_ok()).unwrap();
    });
    assert!(
        rx.recv_timeout(std::time::Duration::from_millis(150))
            .is_err(),
        "the second writer waits while the board is locked"
    );
    // Another board is not held up by this one.
    let k = anlegen(&v, "Anderes", None, None, None).unwrap();
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_lege", "element": neu_el(text_el("y")), "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    drop(gehalten);
    assert!(rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap());
    zweiter.join().unwrap();
    assert_eq!(lesen(&v, BEISPIEL).unwrap().elemente.len(), 7);
}

/// Review of B5 (0.8.11): a writer that waited for the lock while the board was deleted must
/// not bring its folder back as a ghost.
#[test]
fn a_writer_waiting_while_the_board_is_deleted_writes_nothing() {
    let (d, v) = beispiel();
    let gehalten = sperre(&v, BEISPIEL.parse().unwrap()).unwrap();
    let v2 = Vault::open(d.path()).unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let zweiter = std::thread::spawn(move || {
        let r = anhaengen(
            &v2,
            BEISPIEL,
            ev(json!({"art": "brett_lege", "element": neu_el(text_el("x")), "wer": "ich"})),
            jetzt(),
        );
        tx.send(r.map_err(|e| e.to_string())).unwrap();
    });
    assert!(rx
        .recv_timeout(std::time::Duration::from_millis(150))
        .is_err());
    // What `whiteboards::loeschen` does under the lock.
    let ordner = v.path(BEISPIEL_ORDNER);
    std::fs::rename(&ordner, d.path().join("weg")).unwrap();
    drop(gehalten);
    let e = rx
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap()
        .unwrap_err();
    zweiter.join().unwrap();
    assert!(e.contains("Kein Brett"), "{e}");
    assert!(!ordner.exists(), "no ghost folder");
}

#[test]
fn the_short_view_gives_what_he_wrote_himself_whole() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Eigen", None, None, None).unwrap();
    let lang = "Ich nehme den Brewster-Winkel, weil dort nichts reflektiert wird.";
    for wer in ["ich", "tutor"] {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_lege", "element": {"art": "text", "id": Id::new().to_string(), "x": 0, "y": 0, "text": lang}, "wer": wer})),
            jetzt(),
        )
        .unwrap();
    }
    let kz = kurz(&lesen(&v, &k.id).unwrap(), &BTreeMap::new());
    assert_eq!(kz["elemente"][0]["kurz"], lang);
    assert_eq!(kz["elemente"][1]["kurz"], "Ich nehme den Brewst…");
}

fn rechnung_el() -> Value {
    neu_el(
        json!({"art": "rechnung", "x": 2, "y": 2, "titel": "Feld einer Punktladung", "zeilen": [
            {"links": "$\\oint \\vec E\\cdot d\\vec A$", "rechts": "$\\frac{Q}{\\varepsilon_0}$"},
            {"links": "$\\htmlClass{t-e}{E}\\cdot 4\\pi r^2$", "rechts": "$\\frac{Q}{\\varepsilon_0}$", "warum": "Kugelfläche"},
            {"links": "$E$", "zeichen": "\\approx", "rechts": "$9 \\cdot 10^9\\,\\frac{Q}{r^2}$"},
        ]}),
    )
}

fn graph_el() -> Value {
    neu_el(
        json!({"art": "graph", "x": 50, "y": 2, "b": 40, "h": 30, "titel": "E(r)", "variable": "r",
            "funktionen": [{"ausdruck": "Q/(4*pi*r^2)", "name": "$E(r)$", "farbe": "accent"}],
            "x_achse": {"von": 0, "bis": 4, "name": "r", "einheit": "m"},
            "y_achse": {"von": 0, "bis": 4.2, "name": "E", "einheit": "V/m"},
            "regler": [{"name": "Q", "von": 1, "bis": 3, "wert": 1, "schritt": 0.5}]}),
    )
}

fn tabelle_el() -> Value {
    neu_el(json!({"art": "tabelle", "x": 50, "y": 40, "b": 30, "h": 20,
            "spalten": [{"name": "r", "einheit": "m"}, {"name": "$E(r)$"}],
            "zeilen": [[1, 1.0], [2, 0.25], [3, "klein"]]}))
}

fn dreid_el() -> Value {
    neu_el(
        json!({"art": "dreid", "x": 100, "y": 2, "b": 40, "h": 40, "bereich": 5,
            "koerper": [{"form": "kugel", "ort": [0, 0, 0], "mass": [1, 1, 1], "farbe": "pink"}],
            "pfeile": [{"von": [0, 0, 0], "nach": [0, 0, 3], "text": "$\\vec E$"}],
            "feld": {"x": "Q*x/(x^2+y^2+z^2)^1.5", "y": "Q*y/(x^2+y^2+z^2)^1.5", "z": "Q*z/(x^2+y^2+z^2)^1.5", "gitter": 5},
            "regler": [{"name": "Q", "von": -2, "bis": 2, "wert": 1}]}),
    )
}

fn strich_el() -> Value {
    neu_el(
        json!({"art": "strich", "punkte": [[0, 0], [1.5, 2], [3, -1]], "breite": 0.3, "farbe": "rot"}),
    )
}

#[test]
fn the_tiles_of_06_follow_their_rules() {
    for e in [
        rechnung_el(),
        graph_el(),
        tabelle_el(),
        dreid_el(),
        strich_el(),
    ] {
        assert_eq!(pruefe_element(e.as_object().unwrap()), Ok(()), "{e}");
    }
    // Each case breaks one field of a good tile; the message names it.
    let lang = |n: usize| json!("x".repeat(n));
    let faelle: [(Value, &str, Value, &str); 27] = [
        (rechnung_el(), "/zeilen", json!([]), "1 bis 50"),
        (
            rechnung_el(),
            "/zeilen/0/links",
            json!("E"),
            "zeilen[0].links",
        ),
        (
            rechnung_el(),
            "/zeilen/1/rechts",
            json!("$a$ und $b$"),
            "zeilen[1].rechts",
        ),
        (
            rechnung_el(),
            "/zeilen/0/links",
            json!("$\\href{x}{y}$"),
            "\\href",
        ),
        (rechnung_el(), "/zeilen/0/zeichen", json!("\\to"), "zeichen"),
        (
            rechnung_el(),
            "/zeilen/0/farbe",
            json!("rot"),
            "unknown field",
        ),
        (rechnung_el(), "/zeilen/0/warum", lang(81), "81 Zeichen"),
        (rechnung_el(), "/b", json!(0), "1 bis 2 000"),
        (graph_el(), "/funktionen", json!([]), "1 bis 5"),
        (
            graph_el(),
            "/funktionen/0/ausdruck",
            json!("alert('x')"),
            "Rechenausdruck",
        ),
        (
            graph_el(),
            "/funktionen/0/ausdruck",
            json!("<b>"),
            "Rechenausdruck",
        ),
        (graph_el(), "/variable", json!("2r"), "variable"),
        (graph_el(), "/x_achse/bis", json!(0), "x_achse.von"),
        (graph_el(), "/y_achse/von", json!(1e10), "±1e9"),
        (graph_el(), "/x_achse/einheit", json!("$\\url{x}$"), "\\url"),
        (graph_el(), "/regler/0/wert", json!(5), "regler[0].wert"),
        (graph_el(), "/regler/0/name", json!("Q-1"), "regler[0].name"),
        (graph_el(), "/regler/0/schritt", json!(0), "schritt"),
        (graph_el(), "/h", json!(2001), "1 bis 2 000"),
        (tabelle_el(), "/zeilen/1", json!([2]), "2 Spalten"),
        (tabelle_el(), "/zeilen/0/0", lang(61), "61 Zeichen"),
        (tabelle_el(), "/spalten", json!([]), "1 bis 8"),
        (tabelle_el(), "/graph", json!("oben"), "ULID"),
        (
            dreid_el(),
            "/koerper/0/mass",
            json!([1, 0, 1]),
            "größer als 0",
        ),
        (dreid_el(), "/koerper/0/form", json!("kegel"), "kegel"),
        (dreid_el(), "/feld/gitter", json!(10), "2 bis 9"),
        (strich_el(), "/breite", json!(11), "0,1 und 10"),
    ];
    for (mut e, wo, wert, wort) in faelle {
        match e.pointer_mut(wo) {
            Some(alt) => *alt = wert,
            None => {
                let (eltern, k) = wo.rsplit_once('/').unwrap();
                e.pointer_mut(eltern).unwrap()[k] = wert;
            }
        }
        let f = pruefe_element(e.as_object().unwrap()).unwrap_err();
        assert!(f.contains(wort), "{wo}: {f}");
    }
    // A missing field is named itself, not the one before it (Nachtest 0.6, N8).
    let mut ohne = graph_el();
    ohne.as_object_mut().unwrap().remove("x_achse");
    let f = pruefe_element(ohne.as_object().unwrap()).unwrap_err();
    assert!(
        f.contains("missing field `x_achse`") && !f.contains("`funktionen`"),
        "{f}"
    );
    let nur = |e: Value| pruefe_element(neu_el(e).as_object().unwrap()).unwrap_err();
    assert!(nur(json!({"art": "dreid", "x": 0, "y": 0, "b": 9, "h": 9}))
        .contains("`koerper`, `pfeile` oder `feld`"));
    assert!(nur(json!({"art": "strich", "punkte": []})).contains("1 bis 2000"));
    assert!(nur(json!({"art": "strich", "punkte": [[0, 20000]]})).contains("10 000"));
    // 2 000 points of one stroke stay below the 64 KB of a line.
    let viele: Vec<[f64; 2]> = (0..2000)
        .map(|i| [-9999.5 + f64::from(i), 9999.25])
        .collect();
    assert!(json!({"art": "strich", "punkte": viele}).to_string().len() < MAX_ZEILE);
}

#[test]
fn the_tiles_of_06_are_laid_changed_and_read_by_the_tutor() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Gauß", None, None, None).unwrap();
    let alle = [
        rechnung_el(),
        graph_el(),
        tabelle_el(),
        dreid_el(),
        strich_el(),
    ];
    let evs = alle
        .iter()
        .map(|e| ev(json!({"art": "brett_lege", "element": e, "wer": "tutor"})))
        .collect();
    anhaengen_alle(&v, &b.id, evs, jetzt()).unwrap();
    // A new line is a change of the tile: the old lines stay, the whole list is replaced.
    let id = alle[0]["id"].as_str().unwrap();
    let mut zeilen = alle[0]["zeilen"].clone();
    zeilen.as_array_mut().unwrap().push(
        json!({"links": "$E$", "rechts": "$\\frac{1}{4\\pi\\varepsilon_0}\\frac{Q}{r^2}$", "warum": "rüberbringen"}),
    );
    let aendere = |felder: Value| {
        anhaengen(
            &v,
            &b.id,
            ev(json!({"art": "brett_aendere", "id": id, "felder": felder, "wer": "tutor"})),
            jetzt(),
        )
    };
    aendere(json!({"zeilen": zeilen})).unwrap();
    let f = aendere(json!({"zeilen": [{"links": "$E$"}]}))
        .unwrap_err()
        .to_string();
    assert!(f.contains("rechts"), "{f}");
    let f = aendere(json!({"h": 5})).unwrap_err().to_string();
    assert!(f.contains("`h`"), "{f}");

    let st = lesen(&v, &b.id).unwrap();
    assert_eq!(
        (st.elemente.len(), st.fremde.len(), st.gemeldet.len()),
        (5, 0, 0)
    );
    assert_eq!(
        st.elemente[0].element["zeilen"].as_array().unwrap().len(),
        4
    );
    // Numbers stay as written.
    assert_eq!(st.elemente[2].element["zeilen"][0], json!([1, 1.0]));
    let k = kurz(&st, &BTreeMap::new());
    assert_eq!(k["elemente"][0]["kurz"], "Feld einer Punktladu…");
    // Four lines of a calculation take their room, a stroke the box around its points.
    assert_eq!(k["elemente"][0]["lage"], json!([2, 2, 40, 31]));
    assert_eq!(k["elemente"][4]["lage"], json!([0, -1, 3, 3]));
    // Test report 0.6, finding 8: the tutor reads the lines, the sliders and the strokes.
    assert_eq!(k["elemente"][0]["zeilen"], st.elemente[0].element["zeilen"]);
    assert_eq!(k["elemente"][1]["regler"][0]["name"], "Q");
    assert_eq!(k["elemente"][1]["variable"], "r");
    assert_eq!(k["elemente"][1]["funktionen"], alle[1]["funktionen"]);
    assert_eq!(k["elemente"][3]["regler"], alle[3]["regler"]);
    // The tutor's own stroke stays a tile he can name, without its points.
    assert_eq!(k["elemente"][4]["id"], alle[4]["id"]);
    assert!(k["elemente"][4].get("punkte").is_none());

    // Audit 0.6, 14: the learner's strokes go as a picture; `kurz` gives them as one entry.
    let lang: Vec<[f64; 2]> = (0..100).map(|i| [f64::from(i), 0.0]).collect();
    let evs = (0..300)
        .map(|i| {
            let mut el = neu_el(json!({"art": "strich", "punkte": lang, "breite": 0.3}));
            el["punkte"][0] = json!([0, -i]);
            ev(json!({"art": "brett_lege", "element": el, "wer": "ich"}))
        })
        .collect();
    anhaengen_alle(&v, &b.id, evs, jetzt()).unwrap();
    let k = kurz(&lesen(&v, &b.id).unwrap(), &BTreeMap::new());
    let el = k["elemente"].as_array().unwrap();
    assert_eq!(el.len(), 6);
    assert_eq!(
        el[5],
        json!({"art": "strich", "wer": "ich", "anzahl": 300, "lage": [0, -299, 99, 300]})
    );
    assert!(k.to_string().len() < 2000, "{}", k.to_string().len());
}

#[test]
fn graph_groesse_is_checked_and_changed() {
    let mut g = graph_el();
    g["groesse"] = json!("gross");
    pruefe_element(g.as_object().unwrap()).unwrap();

    let mut schlecht = graph_el();
    schlecht["groesse"] = json!("riesig");
    let err = pruefe_element(schlecht.as_object().unwrap()).unwrap_err();
    assert!(err.contains("riesig"), "{err}");

    let (_d, v) = beispiel();
    let b = anlegen(&v, "Graph", None, None, None).unwrap();
    let basis = graph_el();
    let id = basis["id"].as_str().unwrap().to_string();
    anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_lege", "element": basis, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_aendere", "id": id, "felder": {"groesse": "gross"}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &b.id).unwrap();
    assert_eq!(st.elemente[0].element["groesse"], "gross");
}

#[test]
fn lektion_tile_respects_missing_and_kept_back_and_warns_in_pruefe() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Lektionen", None, None, None).unwrap();
    let el_id = Id::new().to_string();

    // Known lesson is laid and shows up in the state.
    anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_lege", "element": {"art": "lektion", "id": el_id, "ziel": LEKTION, "x": 2, "y": 2, "b": 40, "h": 30}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &b.id).unwrap();
    assert_eq!(st.elemente.len(), 1);
    assert_eq!(st.elemente[0].element["art"], "lektion");
    assert_eq!(st.elemente[0].element["ziel"], LEKTION);

    // Unknown ID and bad ULID are refused on lay and on change of `ziel`.
    let fehlt_id = Id::new().to_string();
    let err = anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_lege", "element": {"art": "lektion", "id": Id::new().to_string(), "ziel": fehlt_id, "x": 0, "y": 0, "b": 20, "h": 20}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("`ziel`"), "{err}");

    let err = anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_lege", "element": {"art": "lektion", "id": Id::new().to_string(), "ziel": "keine-ulid", "x": 0, "y": 0, "b": 20, "h": 20}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("`ziel` gibt es im Vault nicht"), "{err}");
    assert!(pruefe_element(
        json!({"art": "lektion", "id": Id::new().to_string(), "ziel": "keine-ulid", "x": 0, "y": 0, "b": 20, "h": 20})
            .as_object()
            .unwrap()
    )
    .unwrap_err()
    .contains("Lektions-ID"));

    let err = anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_aendere", "id": el_id, "felder": {"ziel": fehlt_id}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("`ziel`"), "{err}");

    // Lesson belonging to a held-back exam is refused and its text is never returned.
    let fach = objekte::find(&v, FACH.parse().unwrap()).unwrap().unwrap();
    let geheim = objekte::create(
        &v,
        objekte::Typ::Lektion,
        "Geheim",
        Some(FACH.parse().unwrap()),
    )
    .unwrap();
    let gid = geheim.id().unwrap();
    std::fs::write(
        &geheim.path,
        format!("---\nid: {gid}\ntyp: lektion\nschema: 1\ntitel: Geheim\nfach: {FACH}\n---\nVERTRAULICH\n"),
    )
    .unwrap();
    // Lay `geheim` while it is still open, then hold back its exam afterwards.
    let geheim_el_id = Id::new().to_string();
    anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_lege", "element": {"art": "lektion", "id": geheim_el_id, "ziel": gid.to_string(), "x": 45, "y": 2, "b": 40, "h": 30}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    let pruefungen = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&pruefungen).unwrap();
    let pid = Id::new();
    std::fs::write(
        pruefungen.join(format!("{pid}-klausur.md")),
        format!(
            "---\nid: {pid}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{gid}']\n---\n"
        ),
    )
    .unwrap();

    let err = anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_lege", "element": {"art": "lektion", "id": Id::new().to_string(), "ziel": gid.to_string(), "x": 0, "y": 0, "b": 20, "h": 20}, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("zurückgehaltenen Prüfung"), "{err}");
    let err = crate::lektion::lesen(&v, &gid.to_string())
        .unwrap_err()
        .to_string();
    assert!(err.contains("zurückgehaltenen Prüfung"), "{err}");
    assert!(!err.contains("VERTRAULICH"), "{err}");

    // `lern pruefe` warns for a lying `lektion` that became held back, and when a target file is removed.
    let lektion_pfad = objekte::find(&v, LEKTION.parse().unwrap())
        .unwrap()
        .unwrap()
        .path;
    std::fs::remove_file(&lektion_pfad).unwrap();
    let (_, befunde) = pruefe(&v).unwrap();
    assert!(
        befunde.iter().any(|(_, bf)| {
            bf.schwere == Schwere::Warnung
                && bf.text.contains(&geheim_el_id)
                && bf.text.contains("zurückgehaltenen Prüfung")
        }),
        "{befunde:#?}"
    );
    assert!(
        befunde.iter().any(|(_, bf)| {
            bf.schwere == Schwere::Warnung && bf.text.contains(&el_id) && bf.text.contains("`ziel`")
        }),
        "{befunde:#?}"
    );
}

#[test]
fn old_applet_and_tafel_can_still_be_laid_after_real_umzug() {
    let (_src_dir, v) = beispiel();
    let ziel_dir = tempfile::tempdir().unwrap();
    let cortex = ziel_dir.path().join("Testfach Mechanik");
    for sub in crate::dateien::CORTEX_ORDNER {
        std::fs::create_dir_all(cortex.join(sub)).unwrap();
    }
    let tafel = tafeln::schreiben(
        &v,
        &tafeln::neu(
            &v,
            "Alte HTML-Seite",
            tafeln::Quelle::Html("<p>Gauß</p>"),
            Some(THEMA),
            &[],
            jetzt(),
        )
        .unwrap(),
    )
    .unwrap();

    let bericht = crate::umzug::umzug(
        &v,
        &crate::umzug::UmzugOptionen {
            nach: ziel_dir.path().to_path_buf(),
            zuordnungen: std::collections::HashMap::new(),
            wirklich: true,
        },
    )
    .unwrap();
    assert!(bericht.zaehlung().0 > 0);

    let b = anlegen(&v, "Nach Umzug", None, None, None).unwrap();
    anhaengen_alle(
        &v,
        &b.id,
        vec![
            ev(json!({"art": "brett_lege", "element": {"art": "applet", "id": Id::new().to_string(), "ziel": "test-feder", "x": 2, "y": 2, "b": 40, "h": 30}, "wer": "tutor"})),
            ev(json!({"art": "brett_lege", "element": {"art": "tafel", "id": Id::new().to_string(), "ziel": tafel.id, "x": 46, "y": 2, "b": 40, "h": 30}, "wer": "tutor"})),
            ev(json!({"art": "brett_lege", "element": {"art": "lektion", "id": Id::new().to_string(), "ziel": LEKTION, "x": 90, "y": 2, "b": 40, "h": 30}, "wer": "tutor"})),
        ],
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &b.id).unwrap();
    assert_eq!(st.elemente.len(), 3);
    assert_eq!(st.elemente[0].element["art"], "applet");
    assert_eq!(st.elemente[1].element["art"], "tafel");
    assert_eq!(st.elemente[2].element["art"], "lektion");
}

#[test]
fn the_short_view_takes_the_boxes_the_app_shows() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Lage", None, None, None).unwrap();
    let (r, g) = (rechnung_el(), graph_el());
    let (rid, gid) = (r["id"].as_str().unwrap(), g["id"].as_str().unwrap());
    let evs = [&r, &g].map(|e| ev(json!({"art": "brett_lege", "element": e, "wer": "tutor"})));
    anhaengen_alle(&v, &b.id, evs.into(), jetzt()).unwrap();
    let st = lesen(&v, &b.id).unwrap();

    // Guessed: three lines at 6.5 units and 5 for title and margins (overall view, finding 1).
    let geschaetzt = kurz(&st, &BTreeMap::new());
    assert_eq!(geschaetzt["elemente"][0]["lage"], json!([2, 2, 40, 25]));

    // Shown: the app pushed the graph below the calculation, which is wider than guessed.
    let kisten = BTreeMap::from([
        (rid.to_string(), [2, 2, 65, 30]),
        (gid.to_string(), [50, 34, 40, 30]),
        ("01M75B3740M9S346Q3D25VT4F9".to_string(), [0, 500, 10, 10]),
    ]);
    let k = kurz(&st, &kisten);
    assert_eq!(k["elemente"][0]["lage"], json!([2, 2, 65, 30]));
    assert_eq!(k["elemente"][1]["lage"], json!([50, 34, 40, 30]));
    // The core lays the next tile by them: below the graph as shown, not as guessed.
    let mut neu = neu_el(json!({"art": "formel", "formel": "$E$"}));
    platz::lege(
        platz::liegt(&st, &kisten),
        vec![neu.as_object_mut().unwrap()],
    )
    .unwrap();
    assert_eq!((&neu["x"], &neu["y"]), (&json!(2), &json!(68)));

    // From the stage state: the board on either side, not another one, not an old state.
    let zustand = |brett: crate::buehne::BrettSicht, links: bool| {
        let z = crate::buehne::Zustand {
            ansicht: "tutor".into(),
            brett: (!links).then(|| brett.clone()),
            links: links.then(|| crate::buehne::Links {
                brett: Some(brett.clone()),
                ..Default::default()
            }),
            ..Default::default()
        };
        crate::buehne::zustand_schreiben(&v, &z, jetzt()).unwrap();
    };
    let sicht = |id: &str| crate::buehne::BrettSicht {
        id: id.into(),
        schritt: None,
        schritte: 0,
        kisten: kisten.clone(),
    };
    assert!(gezeigt(&v, &b.id, jetzt()).is_empty(), "no state yet");
    zustand(sicht(&b.id), false);
    assert_eq!(gezeigt(&v, &b.id, jetzt()), kisten);
    zustand(sicht(&b.id), true);
    assert_eq!(gezeigt(&v, &b.id, jetzt()), kisten);
    zustand(sicht(BEISPIEL), false);
    assert!(gezeigt(&v, &b.id, jetzt()).is_empty());
    zustand(sicht(&b.id), false);
    let spaeter = jetzt() + chrono::Duration::minutes(crate::buehne::FRISCH_MINUTEN + 1);
    assert!(gezeigt(&v, &b.id, spaeter).is_empty());
}

/// 0.7, G1: a picture is a tile of its own; its file lies under `anhang/` like one of a lesson.
#[test]
fn a_picture_names_a_file_under_anhang() {
    let el = |pfad: &str| {
        let el = json!({"art": "bild", "id": Id::new().to_string(), "x": 0, "y": 0, "b": 30,
            "h": 20, "pfad": pfad, "text": "Skizze der Kugel"});
        pruefe_element(el.as_object().unwrap())
    };
    assert_eq!(el("anhang/wb/kugel.png"), Ok(()));
    for pfad in [
        "kugel.png",
        "anhang/../geheim.png",
        "https://x.org/a.png",
        "anhang/a.exe",
    ] {
        assert!(el(pfad).unwrap_err().contains("`pfad`"), "{pfad}");
    }
}

/// 0.7, I4: a pasted picture lands under `anhang/wb/` with a new name, its ending from its bytes,
/// and only within the rules of the bridge (`docs/format/bilder.md`).
#[test]
fn a_pasted_picture_is_stored_under_anhang() {
    let (_dir, v) = beispiel();
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    png.extend(40u32.to_be_bytes());
    png.extend(30u32.to_be_bytes());
    png.extend([8, 6, 0, 0, 0]);
    let pfad = bild_ablegen(&v, &png).unwrap();
    assert!(
        pfad.starts_with("anhang/wb/") && pfad.ends_with(".png"),
        "{pfad}"
    );
    assert_eq!(std::fs::read(v.root().join(&pfad)).unwrap(), png);
    assert_ne!(bild_ablegen(&v, &png).unwrap(), pfad);
    let el = json!({"art": "bild", "id": Id::new().to_string(), "x": 0, "y": 0, "b": 30,
        "h": 20, "pfad": pfad});
    assert_eq!(pruefe_element(el.as_object().unwrap()), Ok(()));

    assert!(bild_ablegen(&v, b"GIF89a").is_err());
    let mut riesig = png.clone();
    riesig.resize(crate::bruecke::MAX_BILD + 1, 0);
    assert!(bild_ablegen(&v, &riesig)
        .unwrap_err()
        .to_string()
        .contains("groß"));
}

/// 0.8, G1: `herkunft` (place in script or `"hergeleitet"`) and `marke` on `formel`, `zeile`, and
/// `rechnung` lines, both optional so old lines remain valid.
#[test]
fn formula_tiles_and_calculation_lines_support_herkunft_and_marke() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Formeln", None, None, None).unwrap();
    let datei = Id::new().to_string();
    let f_id = Id::new().to_string();
    let z_id = Id::new().to_string();
    let r_id = Id::new().to_string();

    // Old lines without `herkunft` and `marke` remain valid.
    for el in [
        json!({"art": "formel", "id": Id::new().to_string(), "x": 0, "y": 0, "formel": "$E=mc^2$"}),
        json!({"art": "zeile", "id": Id::new().to_string(), "x": 0, "y": 5, "rechnung": "r1", "formel": "$F=ma$"}),
        json!({"art": "rechnung", "id": Id::new().to_string(), "x": 0, "y": 10,
            "zeilen": [{"links": "$a$", "rechts": "$b$"}]}),
    ] {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_lege", "wer": "tutor", "element": el})),
            jetzt(),
        )
        .unwrap();
    }

    // New lines with `herkunft` (Quelle or "hergeleitet") and `marke`; laid by the learner, as
    // from the tutor the marked formula would grow the calculation before it (WB2).
    for el in [
        json!({"art": "formel", "id": f_id, "x": 10, "y": 0, "formel": "$\\tan\\theta_B = n_2/n_1$",
            "herkunft": {"datei": datei, "seite": 42, "abschnitt": "2.3 Brewster"},
            "marke": "auswendig"}),
        json!({"art": "zeile", "id": z_id, "x": 10, "y": 5, "rechnung": "r2", "formel": "$p=mv$",
            "herkunft": "hergeleitet", "marke": "hergeleitet"}),
        json!({"art": "rechnung", "id": r_id, "x": 10, "y": 10, "zeilen": [
            {"links": "$E$", "rechts": "$h\\nu$",
             "herkunft": {"datei": datei, "seite": 3}, "marke": "formelblatt"},
            {"links": "$\\lambda$", "rechts": "$c/\\nu$",
             "herkunft": "hergeleitet", "marke": "hergeleitet"}
        ]}),
    ] {
        anhaengen(
            &v,
            &k.id,
            ev(json!({"art": "brett_lege", "wer": "ich", "element": el})),
            jetzt(),
        )
        .unwrap();
    }

    // Changing `marke` via `brett_aendere` works on `formel` and `zeile`.
    anhaengen(
        &v,
        &k.id,
        ev(json!({"art": "brett_aendere", "id": f_id, "felder": {"marke": "formelblatt"}, "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &k.id).unwrap();
    let formel = st
        .elemente
        .iter()
        .find(|l| l.element["id"] == f_id)
        .unwrap();
    assert_eq!(formel.element["marke"], "formelblatt");
    assert_eq!(formel.element["herkunft"]["seite"], 42);

    // Invalid `marke` or `herkunft` is refused.
    for bad in [
        json!({"art": "formel", "id": Id::new().to_string(), "x": 0, "y": 0, "formel": "$x$",
            "marke": "wichtig"}),
        json!({"art": "formel", "id": Id::new().to_string(), "x": 0, "y": 0, "formel": "$x$",
            "herkunft": "skript"}),
        json!({"art": "formel", "id": Id::new().to_string(), "x": 0, "y": 0, "formel": "$x$",
            "herkunft": {"seite": 2}}),
        json!({"art": "rechnung", "id": Id::new().to_string(), "x": 0, "y": 0,
            "zeilen": [{"links": "$a$", "rechts": "$b$", "herkunft": {"datei": "keine-ulid"}}]}),
        json!({"art": "rechnung", "id": Id::new().to_string(), "x": 0, "y": 0,
            "zeilen": [{"links": "$a$", "rechts": "$b$", "marke": "falsch"}]}),
    ] {
        assert!(
            pruefe_element(bad.as_object().unwrap()).is_err(),
            "should fail: {bad}"
        );
    }
}

#[test]
fn a_stroke_gives_the_state_reading_would_give() {
    let (_d, v) = beispiel();
    // A torn line stays reported in the state given back.
    let log = v.root().join(BEISPIEL_ORDNER).join("pc-2026-11.jsonl");
    std::fs::write(&log, "kein json\n").unwrap();
    let st = anhaengen_und_lesen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_lege", "element": strich_el(), "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    assert!(!st.gemeldet.is_empty());
    assert_eq!(st, lesen(&v, BEISPIEL).unwrap());
    // An answer carries its time in the state given back, as reading gives it.
    let f = Id::new().to_string();
    anhaengen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_lege", "element": frage_el(&f), "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();
    let st = anhaengen_und_lesen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_antwort", "id": f, "gewaehlt": 0, "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    assert!(!st.antworten.last().unwrap().t.is_empty());
    assert_eq!(st, lesen(&v, BEISPIEL).unwrap());
}

/// FORMAT.md rule 6: a session line without `art` (by hand, from Sync, from another version)
/// does not stop a board from being read or written.
#[test]
fn a_session_line_without_art_does_not_stop_a_board() {
    let (_d, v) = beispiel();
    let ordner = v.path(protokoll::ORDNER);
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join("pc-2026-11.jsonl"),
        "{\"t\":\"2026-11-25T10:00:00Z\"}\n",
    )
    .unwrap();
    assert!(!lesen(&v, BEISPIEL).unwrap().mit_art);
    let st = anhaengen_und_lesen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_lege", "element": strich_el(), "wer": "ich"})),
        jetzt(),
    )
    .unwrap();
    assert!(!st.mit_art);
}

// ---- 0.8.9 (G1): notes, PDFs, boards and groups as tiles ----

/// A Datei-Vault with the Cortex `T3` and these files in it.
fn drive_mit(v: &Vault, dateien_: &[&str]) -> (tempfile::TempDir, Id) {
    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir(drive.path().join("T3")).unwrap();
    for p in dateien_ {
        std::fs::write(drive.path().join(p), "x").unwrap();
    }
    let vid = crate::dateien::einrichten(v, drive.path()).unwrap().id;
    crate::dateien::schalter_setzen(v, vid, "T3", crate::dateien::Schalter::Cortex, true).unwrap();
    crate::dateien::einlesen(v, vid).unwrap();
    (drive, vid)
}

fn kennung_von(v: &Vault, vid: Id, pfad: &str) -> String {
    crate::dateien::dateien(v, vid)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad == pfad)
        .unwrap()
        .kennung
        .to_string()
}

fn kachel(art: &str, ziel: &str) -> Value {
    json!({"art": art, "id": Id::new().to_string(), "ziel": ziel, "x": 0, "y": 0, "b": 30, "h": 20})
}

fn lege_ich(v: &Vault, brett: &str, el: &Value) -> std::result::Result<(), String> {
    anhaengen(
        v,
        brett,
        ev(json!({"art": "brett_lege", "element": el, "wer": "ich"})),
        jetzt(),
    )
    .map(drop)
    .map_err(|e| e.to_string())
}

#[test]
fn notes_pdfs_boards_and_groups_lie_and_are_read_tolerantly() {
    let ziel = Id::new().to_string();
    let mut notiz = kachel("notiz", &ziel);
    notiz["zoom"] = json!(2); // a field of a newer version
    let gruppe = json!({"art": "gruppe", "id": Id::new().to_string(), "titel": "Optik", "x": -5, "y": 0, "b": 80, "h": 60});
    let mut lang = gruppe.clone();
    lang["id"] = json!(Id::new().to_string());
    lang["titel"] = json!("x".repeat(61));
    let lines: Vec<Value> = [
        notiz.clone(),
        kachel("pdf", &ziel),
        kachel("brett", &ziel),
        gruppe,
        kachel("pdf", "Optik/Blatt3.pdf"),
        lang,
    ]
    .iter()
    .enumerate()
    .map(|(i, el)| json!({"art": "brett_lege", "element": el, "t": t(i as u32), "wer": "ich"}))
    .collect();
    let st = stand(&kopf(), &zeilen("pc-2026-11.jsonl", &lines));
    let arten: Vec<&str> = st
        .elemente
        .iter()
        .map(|l| l.element["art"].as_str().unwrap())
        .collect();
    assert_eq!(arten, ["notiz", "pdf", "brett", "gruppe"]);
    assert!(st.fremde.is_empty());
    assert!(st.elemente[0].element.get("zoom").is_none());
    assert_eq!(
        st.gemeldet
            .iter()
            .map(|g| g.zeile.unwrap())
            .collect::<Vec<_>>(),
        [5, 6]
    );
    assert!(gruende(&st)[0].contains("ULID"), "{:?}", gruende(&st));
    assert!(gruende(&st)[1].contains("titel"), "{:?}", gruende(&st));
    // Writing is strict: the newer field is refused.
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Neu", None, None, None).unwrap();
    assert!(lege_ich(&v, &k.id, &notiz).unwrap_err().contains("`zoom`"));
}

/// Test point 4 and acceptance point 18: a note tile shows a Markdown file, a PDF tile a PDF, both
/// by their fixed ID; the PDF of an exam kept back is never laid and never shown.
#[test]
fn a_note_or_pdf_tile_needs_its_file_here_and_never_shows_an_exam_kept_back() {
    let (d, v) = beispiel();
    let (_drive, vid) = drive_mit(&v, &["T3/Notiz.md", "T3/blatt3.pdf", "T3/alt.pdf"]);
    pdf_zurueckhalten(d.path());
    let (md, pdf, alt) = (
        kennung_von(&v, vid, "T3/Notiz.md"),
        kennung_von(&v, vid, "T3/blatt3.pdf"),
        kennung_von(&v, vid, "T3/alt.pdf"),
    );
    let k = anlegen(&v, "Übersicht", None, None, None).unwrap();
    let notiz = kachel("notiz", &md);
    lege_ich(&v, &k.id, &notiz).unwrap();
    lege_ich(&v, &k.id, &kachel("pdf", &pdf)).unwrap();
    assert!(lege_ich(&v, &k.id, &kachel("notiz", &pdf))
        .unwrap_err()
        .contains("keine Markdown-Datei"));
    assert!(lege_ich(&v, &k.id, &kachel("pdf", &md))
        .unwrap_err()
        .contains("kein PDF"));
    assert!(
        lege_ich(&v, &k.id, &kachel("notiz", &Id::new().to_string()))
            .unwrap_err()
            .contains("gibt es auf diesem Gerät nicht")
    );
    assert!(lege_ich(&v, &k.id, &kachel("pdf", &alt))
        .unwrap_err()
        .contains("zurückgehaltenen"));
    // Changing `ziel` is checked like laying.
    let aendere = ev(
        json!({"art": "brett_aendere", "id": notiz["id"], "felder": {"ziel": pdf}, "wer": "ich"}),
    );
    assert!(anhaengen(&v, &k.id, aendere, jetzt())
        .unwrap_err()
        .to_string()
        .contains("keine Markdown-Datei"));

    // „Kachel gelegt“ with the file.
    let log = protokoll::lesen(&v, Some(&k.id)).unwrap();
    let gelegt: Vec<(&str, &str)> = log
        .iter()
        .filter(|e| e["art"] == "wb_kachel_gelegt")
        .map(|e| {
            (
                e["kachelart"].as_str().unwrap(),
                e["datei"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(gelegt, [("notiz", md.as_str()), ("pdf", pdf.as_str())]);

    // One that got into the log anyway (by hand, or the exam was kept back later) is not shown.
    let verdeckt = kachel("pdf", &alt);
    let log = v.root().join(&k.ordner).join("pc-2026-11.jsonl");
    let mut text = std::fs::read_to_string(&log).unwrap();
    text.push_str(&json!({"art": "brett_lege", "element": verdeckt, "geraet": "pc", "t": "2026-11-12T11:00:00+01:00", "wer": "ich"}).to_string());
    text.push('\n');
    text.push_str(&json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": notiz["id"], "nach": verdeckt["id"], "geraet": "pc", "t": "2026-11-12T11:00:01+01:00", "wer": "ich"}).to_string());
    text.push('\n');
    std::fs::write(&log, text).unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(st.elemente.len(), 2);
    assert!(st.verbindungen.is_empty());
    assert!(st
        .gemeldet
        .iter()
        .any(|g| g.id.as_deref() == verdeckt["id"].as_str() && g.grund.contains("zurückgehalten")));
    let b = befunde_von(&v, &v.root().join(&k.ordner));
    assert!(hat(&b, Schwere::Warnung, "zurückgehalten"), "{b:?}");
}

/// Acceptance point 21: a whiteboard cannot contain itself, not even over others.
#[test]
fn a_board_never_contains_itself_not_even_over_other_boards() {
    let (_d, v) = beispiel();
    let [a, b, c] = ["A", "B", "C"].map(|t| anlegen(&v, t, None, None, None).unwrap().id);
    assert!(lege_ich(&v, &a, &kachel("brett", &a))
        .unwrap_err()
        .contains("nicht selbst enthalten"));
    assert!(lege_ich(&v, &a, &kachel("brett", &Id::new().to_string()))
        .unwrap_err()
        .contains("gibt es im Vault nicht"));
    lege_ich(&v, &a, &kachel("brett", &b)).unwrap();
    let b_zu_c = kachel("brett", &c);
    lege_ich(&v, &b, &b_zu_c).unwrap();
    // C → A would close A → B → C → A.
    assert!(lege_ich(&v, &c, &kachel("brett", &a))
        .unwrap_err()
        .contains("nicht selbst enthalten"));
    // So would pointing B's tile at A instead of C.
    let aendere = ev(
        json!({"art": "brett_aendere", "id": b_zu_c["id"], "felder": {"ziel": a}, "wer": "ich"}),
    );
    assert!(anhaengen(&v, &b, aendere, jetzt())
        .unwrap_err()
        .to_string()
        .contains("nicht selbst enthalten"));
    // Twice the same board is no circle.
    lege_ich(&v, &a, &kachel("brett", &c)).unwrap();
    assert!(protokoll::lesen(&v, Some(&a))
        .unwrap()
        .iter()
        .any(|e| e["art"] == "wb_kachel_gelegt" && e["kachelart"] == "brett"));
}

#[test]
fn a_connection_into_empty_space_lays_the_note_and_edge_together() {
    let (_d, v) = beispiel();
    let (drive, _) = drive_mit(&v, &[]);
    let wb = whiteboards::anlegen(&v, "T3", jetzt()).unwrap();
    let von = kacheln::karte_anlegen(&v, &wb.id, 0.0, 0.0, jetzt()).unwrap();
    let ort = drive.path().join("T3/Whiteboards/Neue Karte 2.md");
    let neu =
        kacheln::karte_anlegen_mit_verbindung(&v, &wb.id, 40.0, 20.0, Some(&von.kachel), jetzt())
            .unwrap();
    let st = lesen(&v, &wb.id).unwrap();
    assert_eq!(st.cortex.as_deref(), Some("T3"));
    assert_eq!(std::fs::read_to_string(ort).unwrap(), "");
    let k = &st.elemente[1].element;
    assert_eq!(k["id"], neu.kachel);
    assert_eq!(k["ziel"], neu.datei.to_string());
    assert_eq!((k["x"].as_f64(), k["y"].as_f64()), (Some(40.0), Some(20.0)));
    assert_eq!(st.verbindungen.len(), 1);
    assert_eq!(
        (&st.verbindungen[0].von, &st.verbindungen[0].nach),
        (&von.kachel, &neu.kachel)
    );
    assert!(
        kacheln::karte_anlegen_mit_verbindung(&v, &wb.id, 40.0, 20.0, Some("fehlt"), jetzt())
            .is_err()
    );
    assert!(!drive.path().join("T3/Whiteboards/Neue Karte 3.md").exists());
    assert_eq!(lesen(&v, &wb.id).unwrap(), st);

    let id = &st.verbindungen[0].id;
    let aendere = |felder| {
        anhaengen(
            &v,
            &wb.id,
            ev(json!({"art": "brett_aendere", "id": id, "felder": felder, "wer": "ich"})),
            jetzt(),
        )
    };
    assert!(serde_json::to_value(&st.verbindungen[0])
        .unwrap()
        .get("richtung")
        .is_none());
    aendere(json!({"text": "gehört dazu"})).unwrap();
    for richtung in ["beide", "ohne", "ziel"] {
        aendere(json!({"richtung": richtung})).unwrap();
        let st = lesen(&v, &wb.id).unwrap();
        assert_eq!(
            serde_json::to_value(&st.verbindungen[0]).unwrap()["richtung"],
            richtung
        );
        assert_eq!(st.verbindungen[0].text.as_deref(), Some("gehört dazu"));
        assert_eq!(
            kurz(&st, &BTreeMap::new())["verbindungen"][0]["richtung"],
            richtung
        );
    }
    aendere(json!({"farbe": "gruen"})).unwrap();
    let st = lesen(&v, &wb.id).unwrap();
    assert_eq!(st.verbindungen[0].farbe, Some(Farbe::Gruen));
    assert_eq!(st.verbindungen[0].text.as_deref(), Some("gehört dazu"));
    assert_eq!(
        kurz(&st, &BTreeMap::new())["verbindungen"][0]["farbe"],
        "gruen"
    );
    assert!(aendere(json!({"farbe": "neongelb"})).is_err());
    aendere(json!({"farbe": null})).unwrap();
    assert_eq!(lesen(&v, &wb.id).unwrap().verbindungen[0].farbe, None);
    assert_eq!(lesen(&v, &wb.id).unwrap().verbindungen[0].seite, None);
    for (wort, seite) in [
        ("oben", Seite::Oben),
        ("rechts", Seite::Rechts),
        ("unten", Seite::Unten),
        ("links", Seite::Links),
    ] {
        aendere(json!({"seite": wort})).unwrap();
        let st = lesen(&v, &wb.id).unwrap();
        assert_eq!(st.verbindungen[0].seite, Some(seite));
        assert_eq!(st.verbindungen[0].text.as_deref(), Some("gehört dazu"));
        assert_eq!(
            kurz(&st, &BTreeMap::new())["verbindungen"][0]["seite"],
            wort
        );
    }
    assert!(aendere(json!({"seite": "mitte"})).is_err());
    // another field keeps the side; null gives it back to the automatic way
    aendere(json!({"farbe": "gruen"})).unwrap();
    assert_eq!(
        lesen(&v, &wb.id).unwrap().verbindungen[0].seite,
        Some(Seite::Links)
    );
    aendere(json!({"farbe": null, "seite": null})).unwrap();
    assert_eq!(lesen(&v, &wb.id).unwrap().verbindungen[0].seite, None);
    // VA2: the side of the start tile, beside the target's.
    aendere(json!({"von_seite": "rechts", "seite": "links"})).unwrap();
    let st = lesen(&v, &wb.id).unwrap();
    assert_eq!(
        (st.verbindungen[0].von_seite, st.verbindungen[0].seite),
        (Some(Seite::Rechts), Some(Seite::Links))
    );
    assert_eq!(
        kurz(&st, &BTreeMap::new())["verbindungen"][0]["von_seite"],
        "rechts"
    );
    assert!(aendere(json!({"von_seite": "mitte", "seite": null})).is_err());
    assert_eq!(
        lesen(&v, &wb.id).unwrap().verbindungen[0].seite,
        Some(Seite::Links),
        "a refused change changes nothing"
    );
    aendere(json!({"von_seite": null})).unwrap();
    assert_eq!(lesen(&v, &wb.id).unwrap().verbindungen[0].von_seite, None);
    // Laid with both sides; the way back is its own connection.
    anhaengen(
        &v,
        &wb.id,
        ev(
            json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": neu.kachel,
            "nach": von.kachel, "von_seite": "unten", "seite": "oben", "wer": "ich"}),
        ),
        jetzt(),
    )
    .unwrap();
    let zurueck = &lesen(&v, &wb.id).unwrap().verbindungen[1];
    assert_eq!(
        (zurueck.von_seite, zurueck.seite),
        (Some(Seite::Unten), Some(Seite::Oben))
    );
    let falsch = json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": von.kachel,
        "nach": neu.kachel, "von_seite": "innen", "wer": "ich"});
    assert!(anhaengen(&v, &wb.id, ev(falsch), jetzt()).is_err());
    assert!(aendere(json!({"richtung": "falsch", "text": null})).is_err());
    assert_eq!(
        lesen(&v, &wb.id).unwrap().verbindungen[0].text.as_deref(),
        Some("gehört dazu")
    );
}

/// Test point 9, acceptance points 29 and 29a: a new card is a new Markdown file beside the
/// whiteboard; what is written on the tile is in the file; renamed, it gets its proposal, and the
/// tile keeps showing it.
#[test]
fn a_new_card_is_a_file_beside_the_whiteboard_and_is_filed_once_renamed() {
    let (_d, v) = beispiel();
    let (drive, vid) = drive_mit(&v, &[]);
    let frei = anlegen(&v, "Frei", None, None, None).unwrap();
    assert!(kacheln::karte_anlegen(&v, &frei.id, 0.0, 0.0, jetzt())
        .unwrap_err()
        .to_string()
        .contains("keinen Cortex"));
    let wb = whiteboards::anlegen(&v, "T3", jetzt()).unwrap();
    let karte = kacheln::karte_anlegen(&v, &wb.id, 10.0, 20.0, jetzt()).unwrap();
    let zweite = kacheln::karte_anlegen(&v, &wb.id, 40.0, 20.0, jetzt()).unwrap();
    let pfad = |k: &kacheln::NeueKarte| {
        kacheln::kachel_datei(&v, &k.datei.to_string())
            .unwrap()
            .unwrap()
            .1
            .pfad
    };
    assert_eq!(pfad(&karte), "T3/Whiteboards/Neue Karte.md");
    assert_eq!(pfad(&zweite), "T3/Whiteboards/Neue Karte 2.md");
    let st = lesen(&v, &wb.id).unwrap();
    let el = &st.elemente[0];
    assert_eq!(
        (
            el.element["art"].as_str(),
            el.element["ziel"].as_str(),
            el.wer
        ),
        (
            Some("notiz"),
            Some(karte.datei.to_string().as_str()),
            Wer::Ich
        )
    );
    assert_eq!(el.element["id"], karte.kachel.as_str());
    // Not renamed yet: no proposal.
    let offen = || {
        crate::dateien::vorschlaege(&v, vid)
            .unwrap()
            .into_iter()
            .map(|p| (p.pfad, p.art, p.cortex))
            .collect::<Vec<_>>()
    };
    assert!(offen().is_empty(), "{:?}", offen());

    // Written on the tile, it is in the file (test point 1), with „Notiz geändert“.
    kacheln::notiz_schreiben(&v, &wb.id, &karte.kachel, "", "Ein Satz.", jetzt()).unwrap();
    let ort = drive.path().join("T3/Whiteboards/Neue Karte.md");
    assert_eq!(std::fs::read_to_string(&ort).unwrap(), "Ein Satz.");
    assert!(
        kacheln::notiz_schreiben(&v, &wb.id, &karte.kachel, "", "Anders", jetzt())
            .unwrap_err()
            .to_string()
            .contains("außerhalb der App geändert")
    );
    let log = protokoll::lesen(&v, Some(&wb.id)).unwrap();
    let geaendert: Vec<&Event> = log
        .iter()
        .filter(|e| e["art"] == "wb_notiz_geaendert")
        .collect();
    assert_eq!(geaendert.len(), 1);
    assert_eq!(geaendert[0]["datei"], karte.datei.to_string());
    assert_eq!(geaendert[0]["kachel"], karte.kachel);
    assert_eq!(geaendert[0]["cortex"], "T3");

    // Renamed: now it gets its proposal as a note of T3 and is filed; the tile still shows it.
    crate::dateien::verschieben(&v, vid, karte.datei, "T3/Whiteboards/Brechung.md").unwrap();
    assert_eq!(
        offen(),
        [(
            "T3/Whiteboards/Brechung.md".to_string(),
            "notiz".to_string(),
            Some("T3".to_string())
        )]
    );
    crate::dateien::vorschlag_uebernehmen(&v, vid, karte.datei, "notiz", Some("T3")).unwrap();
    assert!(offen().is_empty());
    assert_eq!(pfad(&karte), "T3/Whiteboards/Brechung.md");
    let st = lesen(&v, &wb.id).unwrap();
    assert_eq!(st.elemente[0].element["ziel"], karte.datei.to_string());
    kacheln::notiz_schreiben(&v, &wb.id, &karte.kachel, "Ein Satz.", "Zwei.", jetzt()).unwrap();
    assert_eq!(
        std::fs::read_to_string(drive.path().join("T3/Whiteboards/Brechung.md")).unwrap(),
        "Zwei."
    );
    // Only a note tile takes text.
    assert!(
        kacheln::notiz_schreiben(&v, &wb.id, &Id::new().to_string(), "", "x", jetzt())
            .unwrap_err()
            .to_string()
            .contains("keine Notiz-Kachel")
    );
}

#[test]
fn a_solution_sheet_tile_lies_only_on_a_sheet_that_is_there_and_pruefe_warns_if_it_goes() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Übung", None, None, None).unwrap();
    let blatt = crate::loesungsblatt::kern::anlegen(
        &v,
        "Blatt 8, Aufgabe 1",
        b.id.parse().unwrap(),
        crate::loesungsblatt::Sprache::De,
        None,
        None,
    )
    .unwrap();
    let el = kachel("loesungsblatt", &blatt.id.to_string());
    lege_ich(&v, &b.id, &el).unwrap();
    let st = lesen(&v, &b.id).unwrap();
    assert_eq!(st.elemente[0].element["art"], "loesungsblatt");
    assert!(st.fremde.is_empty());

    let fehlt = lege_ich(&v, &b.id, &kachel("loesungsblatt", &Id::new().to_string())).unwrap_err();
    assert!(fehlt.contains("`ziel`"), "{fehlt}");
    assert!(lege_ich(&v, &b.id, &kachel("loesungsblatt", "keine-ulid"))
        .unwrap_err()
        .contains("`ziel`"));

    let (ordner, _) = finde(&v, &b.id).unwrap();
    assert!(!hat(&befunde_von(&v, &ordner), Schwere::Warnung, "`ziel`"));
    for f in std::fs::read_dir(v.path(crate::loesungsblatt::ORDNER)).unwrap() {
        std::fs::remove_file(f.unwrap().path()).unwrap();
    }
    assert!(hat(
        &befunde_von(&v, &ordner),
        Schwere::Warnung,
        "gibt es im Vault nicht"
    ));
}

#[test]
fn loesungsblatt_validates_ausschnitte_lengths_and_withheld_pdfs() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Blatt", None, None, None).unwrap();
    let blatt = crate::loesungsblatt::kern::anlegen(
        &v,
        "Blatt 8",
        b.id.parse().unwrap(),
        crate::loesungsblatt::Sprache::De,
        None,
        None,
    )
    .unwrap();
    let mit = |extra: Value| {
        let mut el = kachel("loesungsblatt", &blatt.id.to_string());
        for (k, val) in extra.as_object().unwrap() {
            el[k] = val.clone();
        }
        el
    };

    // Path traversal in ausschnitte[].quelle is rejected.
    let trav = mit(json!({
        "ausschnitte": [{"quelle": "../geheim.pdf", "seite": 1, "bereich": {"x": 0.1, "y": 0.1, "b": 0.5, "h": 0.2}}]
    }));
    assert!(lege_ich(&v, &b.id, &trav).unwrap_err().contains("quelle"));

    // Out-of-bounds bereich is rejected.
    let bad_bereich = mit(json!({
        "ausschnitte": [{"quelle": "Optik/Skript.pdf", "seite": 1, "bereich": {"x": 0.8, "y": 0.1, "b": 0.5, "h": 0.2}}]
    }));
    assert!(lege_ich(&v, &b.id, &bad_bereich)
        .unwrap_err()
        .contains("bereich"));

    // Overly long text fields are rejected.
    let lang = mit(json!({"aufgabe": "x".repeat(MAX_KASTEN_TITEL + 1)}));
    assert!(lege_ich(&v, &b.id, &lang).unwrap_err().contains("aufgabe"));
    let lang_titel = mit(json!({"titel": "x".repeat(MAX_TITEL + 1)}));
    assert!(lege_ich(&v, &b.id, &lang_titel)
        .unwrap_err()
        .contains("titel"));
    let lang_angabe = mit(json!({"angabe": "x".repeat(MAX_TEXT + 1)}));
    assert!(lege_ich(&v, &b.id, &lang_angabe)
        .unwrap_err()
        .contains("angabe"));

    // Valid ausschnitt is written, then hidden once its PDF belongs to a withheld exam.
    let ok = mit(json!({
        "ausschnitte": [{"quelle": "Klausur_2025.pdf", "seite": 1, "bereich": {"x": 0.1, "y": 0.1, "b": 0.5, "h": 0.2}}]
    }));
    lege_ich(&v, &b.id, &ok).unwrap();
    assert_eq!(lesen(&v, &b.id).unwrap().elemente.len(), 1);

    let fach = Id::new();
    let pruefung = Id::new();
    let pruef_dir = v.path("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&pruef_dir).unwrap();
    std::fs::write(
        pruef_dir.join(format!("{pruefung}-p.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: Klausur_2025.pdf\nteilaufgaben:\n  - nr: \"1\"\n    punkte: 10\n---\n"
        ),
    )
    .unwrap();

    // Reading hides the tile and writing another one is rejected.
    let st = lesen(&v, &b.id).unwrap();
    assert!(st.elemente.is_empty());
    assert!(!st.gemeldet.is_empty());
    let mut ok2 = ok;
    ok2["id"] = json!("L2");
    assert!(lege_ich(&v, &b.id, &ok2)
        .unwrap_err()
        .contains("zurückgehaltenen Prüfung"));
}

#[test]
fn soft_colors_are_known_words_and_old_ones_stay() {
    let alt = ["accent", "gruen", "orange", "pink", "rot", "ink", "muted"];
    let neu = [
        "gelb",
        "blau",
        "himmelblau",
        "tuerkis",
        "hellgruen",
        "mint",
        "sand",
        "pfirsich",
        "rosa",
        "lila",
        "lavendel",
    ];
    for wort in alt.iter().chain(&neu) {
        let f: Farbe = serde_json::from_value(json!(wort)).unwrap();
        assert_eq!(serde_json::to_value(f).unwrap(), json!(wort));
        let m = json!({"farbe": wort});
        assert!(farbe_bekannt(m.as_object().unwrap()), "{wort}");
    }
    let unbekannt = json!({"farbe": "neongelb"});
    assert!(!farbe_bekannt(unbekannt.as_object().unwrap()));
}

#[test]
fn a_connection_with_an_unknown_colour_word_reads_like_one_without_colour() {
    let (a, b, v1) = (
        Id::new().to_string(),
        Id::new().to_string(),
        Id::new().to_string(),
    );
    let mut log = vec![
        json!({"art": "brett_lege", "element": text_el(&a), "t": t(1), "wer": "ich"}),
        json!({"art": "brett_lege", "element": text_el(&b), "t": t(2), "wer": "ich"}),
        json!({"art": "brett_verbinde", "id": v1, "von": a, "nach": b, "farbe": "neongelb", "t": t(3), "wer": "ich"}),
    ];
    let lesen = |log: &[Value]| stand(&kopf(), &zeilen("pc-2026-11.jsonl", log));
    let st = lesen(&log);
    assert!(st.gemeldet.is_empty(), "{:?}", st.gemeldet);
    assert_eq!(st.verbindungen.len(), 1);
    assert_eq!(st.verbindungen[0].farbe, None);

    // A change to an unknown word takes the colour away; a known colour before stays until then.
    log.push(json!({"art": "brett_aendere", "id": v1, "felder": {"farbe": "gruen"}, "t": t(4), "wer": "ich"}));
    assert_eq!(lesen(&log).verbindungen[0].farbe, Some(Farbe::Gruen));
    log.push(json!({"art": "brett_aendere", "id": v1, "felder": {"farbe": "neongelb"}, "t": t(5), "wer": "ich"}));
    let st = lesen(&log);
    assert!(st.gemeldet.is_empty(), "{:?}", st.gemeldet);
    assert_eq!(st.verbindungen[0].farbe, None);
}

#[test]
fn writing_still_refuses_an_unknown_colour_word_at_a_connection() {
    let (_d, v) = beispiel();
    let (a, b) = (Id::new().to_string(), Id::new().to_string());
    for id in [&a, &b] {
        anhaengen(
            &v,
            BEISPIEL,
            ev(json!({"art": "brett_lege", "element": text_el(id), "wer": "ich"})),
            jetzt(),
        )
        .unwrap();
    }
    let verbinde = |farbe: &str| {
        anhaengen(
            &v,
            BEISPIEL,
            ev(
                json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": a, "nach": b, "farbe": farbe, "wer": "ich"}),
            ),
            jetzt(),
        )
    };
    assert!(verbinde("neongelb").is_err());
    assert!(verbinde("gruen").is_ok());
    let id = lesen(&v, BEISPIEL).unwrap().verbindungen[0].id.clone();
    let aendere = |farbe: &str| {
        anhaengen(
            &v,
            BEISPIEL,
            ev(json!({"art": "brett_aendere", "id": id, "felder": {"farbe": farbe}, "wer": "ich"})),
            jetzt(),
        )
    };
    assert!(aendere("neongelb").is_err());
    assert!(aendere("blau").is_ok());
}

/// TW1: a field its `art` does not have no longer throws a whole block away; it is left out.
#[test]
fn a_field_the_art_does_not_have_is_left_out_not_refused() {
    let (_d, v) = beispiel();
    let id = Id::new().to_string();
    anhaengen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_lege", "wer": "tutor", "element": {
            "id": id, "art": "formel", "x": 1, "y": 2, "formel": "$E=mc^2$", "groesse": 3,
        }})),
        jetzt(),
    )
    .unwrap();
    let (ordner, _) = finde(&v, BEISPIEL).unwrap();
    let gelegt: Value = log_zeilen(&ordner)
        .unwrap()
        .into_iter()
        .filter_map(|z| serde_json::from_str::<Value>(&z.text).ok())
        .find(|e| e["element"]["id"] == id.as_str())
        .unwrap();
    assert!(gelegt["element"].get("groesse").is_none());
    assert_eq!(gelegt["element"]["formel"], "$E=mc^2$");
    // From the learner (the app) it may be a newer version's field: still refused.
    let f = anhaengen(
        &v,
        BEISPIEL,
        ev(json!({"art": "brett_lege", "wer": "ich", "element": {
            "id": Id::new().to_string(), "art": "formel", "x": 1, "y": 9, "formel": "$a$", "groesse": 3,
        }})),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(f.contains("`groesse` gibt es bei `formel` nicht"), "{f}");
}

fn formel_ev(formel: &str, extra: Value) -> Event {
    let mut e = json!({"art": "brett_lege", "wer": "tutor", "element": {
        "art": "formel", "id": Id::new().to_string(), "x": 2, "y": 4,
        "formel": formel, "herkunft": "hergeleitet",
    }});
    for (k, v) in extra.as_object().cloned().unwrap_or_default() {
        e[k] = v;
    }
    ev(e)
}

fn rechnungen(st: &BrettStand) -> Vec<&Liegend> {
    st.elemente
        .iter()
        .filter(|l| l.element.get("art").and_then(Value::as_str) == Some("rechnung"))
        .collect()
}

#[test]
fn formulas_laid_one_after_another_on_a_free_board_grow_one_calculation() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Frei", None, None, None).unwrap();
    // One call: three formulas become the rows of one tile.
    anhaengen_alle(
        &v,
        &k.id,
        vec![
            formel_ev("$F = m a$", json!({})),
            formel_ev("$a = F / m$", json!({})),
            formel_ev("$a \\approx 2 \\, \\mathrm{m/s^2}$", json!({})),
        ],
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(st.elemente.len(), 1, "{:?}", st.elemente);
    let r = &st.elemente[0].element;
    assert_eq!(r["art"], "rechnung");
    let zeilen = r["zeilen"].as_array().unwrap();
    assert_eq!(zeilen.len(), 3);
    assert_eq!(zeilen[0]["links"], "$F$");
    assert_eq!(zeilen[0]["rechts"], "$m a$");
    assert!(zeilen[0].get("zeichen").is_none());
    assert_eq!(zeilen[2]["zeichen"], "\\approx");

    // Later calls write on: the rows grow by a change of the tile, nothing new lies there.
    anhaengen_alle(
        &v,
        &k.id,
        vec![formel_ev("$m = F / a$", json!({}))],
        jetzt(),
    )
    .unwrap();
    anhaengen_alle(
        &v,
        &k.id,
        vec![formel_ev("$F = m \\cdot a$", json!({}))],
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(st.elemente.len(), 1);
    assert_eq!(
        st.elemente[0].element["zeilen"].as_array().unwrap().len(),
        5
    );
    assert_eq!(rechnungen(&st).len(), 1);
}

#[test]
fn a_formula_of_an_earlier_call_keeps_its_tile_and_its_id() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Frei", None, None, None).unwrap();
    anhaengen_alle(&v, &k.id, vec![formel_ev("$F = m a$", json!({}))], jetzt()).unwrap();
    anhaengen_alle(
        &v,
        &k.id,
        vec![formel_ev("$a = F / m$", json!({}))],
        jetzt(),
    )
    .unwrap();
    // Two lone formulas: the tutor may still name the first one, so nothing folded.
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(st.elemente.len(), 2);
    assert!(rechnungen(&st).is_empty());
}

#[test]
fn what_is_not_a_plain_run_of_formulas_stays_as_laid() {
    let (_d, v) = beispiel();
    // A step of its own keeps its tile (the step and its sentence belong to an element).
    let k = anlegen(&v, "Frei", None, None, None).unwrap();
    anhaengen_alle(
        &v,
        &k.id,
        vec![
            formel_ev("$F = m a$", json!({"schritt": 1, "satz": "Erst das."})),
            formel_ev("$a = F / m$", json!({"schritt": 2, "satz": "Dann das."})),
        ],
        jetzt(),
    )
    .unwrap();
    assert_eq!(lesen(&v, &k.id).unwrap().elemente.len(), 2);

    // A tile in between, a formula with no relation sign, or a connection to the first one.
    let k = anlegen(&v, "Frei 2", None, None, None).unwrap();
    let text = ev(json!({"art": "brett_lege", "wer": "tutor",
        "element": {"art": "text", "id": Id::new().to_string(), "x": 0, "y": 0, "text": "Dazwischen"}}));
    anhaengen_alle(
        &v,
        &k.id,
        vec![
            formel_ev("$F = m a$", json!({})),
            text,
            formel_ev("$a = F / m$", json!({})),
            formel_ev("$m a$", json!({})),
        ],
        jetzt(),
    )
    .unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!(st.elemente.len(), 4);
    assert!(rechnungen(&st).is_empty());

    let k = anlegen(&v, "Frei 3", None, None, None).unwrap();
    let (a, b) = (
        formel_ev("$F = m a$", json!({})),
        formel_ev("$a = F / m$", json!({})),
    );
    let (ida, idb) = (
        a["element"]["id"].as_str().unwrap().to_string(),
        b["element"]["id"].as_str().unwrap().to_string(),
    );
    let verbinde = ev(json!({"art": "brett_verbinde", "wer": "tutor",
        "id": Id::new().to_string(), "von": ida, "nach": idb}));
    anhaengen_alle(&v, &k.id, vec![a, b, verbinde], jetzt()).unwrap();
    let st = lesen(&v, &k.id).unwrap();
    assert_eq!((st.elemente.len(), st.verbindungen.len()), (2, 1));

    // A board of a topic is not a free one: its tiles stay as laid.
    let k = anlegen(&v, "Federpendel", None, Some(THEMA), None).unwrap();
    anhaengen_alle(
        &v,
        &k.id,
        vec![
            formel_ev("$F = m a$", json!({})),
            formel_ev("$a = F / m$", json!({})),
        ],
        jetzt(),
    )
    .unwrap();
    assert_eq!(lesen(&v, &k.id).unwrap().elemente.len(), 2);
}

#[test]
fn the_first_relation_outside_brackets_splits_a_formula() {
    use super::fortschreiben::teile;
    assert_eq!(
        teile("$F = m a$"),
        Some(("$F$".into(), "=", "$m a$".into()))
    );
    assert_eq!(
        teile("$f(x = 1) \\le \\left( a \\right)$"),
        Some(("$f(x = 1)$".into(), "\\le", "$\\left( a \\right)$".into()))
    );
    assert_eq!(teile("$\\left( a = b \\right)$"), None);
    assert_eq!(teile("$\\{a = b\\} = c$").map(|t| t.1), Some("="));
    assert_eq!(teile("$= b$"), None);
    assert_eq!(teile("$a =$"), None);
    assert_eq!(teile("$\\leq a$"), None);
}

#[test]
fn long_and_ascii_spellings_of_less_and_greater_equal_split_as_the_short_sign() {
    use super::fortschreiben::teile;
    let teil = |f: &str| teile(f).map(|t| (t.0, t.1, t.2));
    for f in ["$a \\leq b$", "$a <= b$"] {
        assert_eq!(teil(f), Some(("$a$".into(), "\\le", "$b$".into())), "{f}");
    }
    for f in ["$a \\geq b$", "$a >= b$"] {
        assert_eq!(teil(f), Some(("$a$".into(), "\\ge", "$b$".into())), "{f}");
    }
    // `\leftarrow` is no `\le`.
    assert_eq!(teile("$a \\leftarrow b$"), None);
}

#[test]
fn the_format_doc_does_not_say_a_double_click_creates_a_note() {
    // The app creates a field only with the text tool and a click (feedback 5. 12.).
    let doc = include_str!("../../../../docs/format/bretter.md");
    for zeile in doc.lines().filter(|z| z.contains("Doppelklick")) {
        assert!(
            zeile.contains("legt nichts an"),
            "double click must not create anything: {zeile}"
        );
    }
}

fn median_dauer(n: usize, mut f: impl FnMut()) -> std::time::Duration {
    let mut zeiten: Vec<_> = (0..n)
        .map(|_| {
            let t = std::time::Instant::now();
            f();
            t.elapsed()
        })
        .collect();
    zeiten.sort_unstable();
    zeiten[zeiten.len() / 2]
}

/// PA11: a block of the tutor asks the log of the board eight times, most of them for the last
/// event of a kind. Measured in release on a log of 5000 board events and 20000 other lines:
/// 8.2 ms per call when each call copied the events, 2.0 ms looking at them in place; this test
/// (5000 events only) takes 0.45 ms in release, about 1 ms in debug. Instead of a wallclock ratio
/// (which flakes under CPU jitter on shared CI runners), the no-copy invariant is checked directly:
/// `protokoll::lesen_ref` borrows from the shared log buffer (`ptr::eq`), and `plan::lauf` does
/// not call `protokoll::lesen`. The limit of the card (5 ms per call) holds in release only.
#[test]
fn looking_up_the_last_plan_does_not_copy_the_log_of_the_board() {
    let (d, v) = beispiel();
    let b = anlegen(&v, "Lang", None, None, None).unwrap();
    let ordner = d.path().join("sitzungen");
    std::fs::create_dir_all(&ordner).unwrap();
    let ereignisse: Vec<Event> = (0..5000)
        .map(|i| {
            ev(json!({"art": "wb_block", "brett": b.id, "block": i,
                "t": format!("2026-11-11T{:02}:{:02}:{:02}+01:00", (i / 3600) % 24, (i / 60) % 60, i % 60),
                "schritte": [{"kachel": "x", "satz": "Ein Satz, der zu diesem Schritt gehört."}]}))
        })
        .collect();
    // A day old, as in a real vault: the buffer does not trust a younger file.
    for p in crate::log::append_many(&ordner, "pc", ereignisse).unwrap() {
        let f = std::fs::File::options().write(true).open(&p).unwrap();
        f.set_times(
            std::fs::FileTimes::new()
                .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(86400)),
        )
        .unwrap();
    }
    let a = protokoll::lesen_ref(&v, Some(&b.id)).unwrap();
    let c = protokoll::lesen_ref(&v, Some(&b.id)).unwrap();
    assert_eq!(a.iter().count(), 5000);
    assert!(
        std::ptr::eq(a.iter().next().unwrap(), c.iter().next().unwrap()),
        "lesen_ref must borrow from the shared log buffer without copying"
    );

    let kopien_vorher = protokoll::lesen_kopien();
    assert!(plan::lauf(&v, &b.id).unwrap().is_none());
    assert_eq!(
        protokoll::lesen_kopien(),
        kopien_vorher,
        "plan::lauf must not fall back to copying the log via protokoll::lesen"
    );
    // Self-check: calling the copying path increments the counter.
    assert_eq!(protokoll::lesen(&v, Some(&b.id)).unwrap().len(), 5000);
    assert_eq!(protokoll::lesen_kopien(), kopien_vorher + 1);

    if !cfg!(debug_assertions) {
        let je = median_dauer(20, || {
            plan::lauf(&v, &b.id).unwrap();
        });
        eprintln!("PA11 lauf bei 5000 Ereignissen (Median): {je:?} je Aufruf");
        assert!(je < std::time::Duration::from_millis(5), "{je:?}");
    }
}

/// PA9: one change of a board with 150 tiles: the append and the state it gives back, and the
/// state alone. Measured in release (150 tiles, nothing else in the log): 0.8 ms to read,
/// 1.2 ms to append and read, 18 KB of JSON to the surface (debug: 2.5 and 3.3 ms). The card
/// allows 10 ms, so nothing is cached; that limit holds in release. Debug uses the median and
/// only guards against a gross fall (100 ms) so shared CI runners do not flake.
#[test]
fn a_change_of_a_board_with_150_tiles_is_fast() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Viele", None, None, None).unwrap();
    for i in 0..150u32 {
        let el = json!({"art": "text", "id": Id::new().to_string(), "text": format!("Kachel {i}"),
                        "x": (i % 10) * 20, "y": (i / 10) * 20});
        anhaengen(
            &v,
            &b.id,
            ev(json!({"art": "brett_lege", "element": el, "wer": "tutor"})),
            jetzt(),
        )
        .unwrap();
    }
    assert_eq!(lesen(&v, &b.id).unwrap().elemente.len(), 150);
    let lesen_je = median_dauer(20, || {
        lesen(&v, &b.id).unwrap();
    });
    let mut i = 0u32;
    let anhaengen_je = median_dauer(20, || {
        let el = json!({"art": "text", "id": Id::new().to_string(), "text": format!("neu {i}"),
                        "x": 1, "y": 1});
        i += 1;
        anhaengen_und_lesen(
            &v,
            &b.id,
            ev(json!({"art": "brett_lege", "element": el, "wer": "ich"})),
            jetzt(),
        )
        .unwrap();
    });
    eprintln!("PA9 150 Kacheln (Median): lesen {lesen_je:?}, anhängen und lesen {anhaengen_je:?}");
    let grenze = std::time::Duration::from_millis(if cfg!(debug_assertions) { 100 } else { 10 });
    assert!(
        lesen_je < grenze && anhaengen_je < grenze,
        "{lesen_je:?} {anhaengen_je:?}"
    );
}

#[test]
fn empty_sheet_hint_is_stripped_from_tutor_text_tiles_and_real_hints_stay() {
    assert_eq!(
        ohne_leeren_hinweis("Feld durch Leiteroperatoren\nHinweis vom Blatt: keiner."),
        "Feld durch Leiteroperatoren"
    );
    assert_eq!(
        ohne_leeren_hinweis("Feld durch Leiteroperatoren; Hinweis vom Blatt: keiner."),
        "Feld durch Leiteroperatoren"
    );
    assert_eq!(
        ohne_leeren_hinweis("Feld durch Leiteroperatoren. Hinweis vom Blatt: keiner."),
        "Feld durch Leiteroperatoren."
    );
    assert_eq!(
        ohne_leeren_hinweis("Feld durch Leiteroperatoren (Hinweis vom Blatt: keiner)."),
        "Feld durch Leiteroperatoren."
    );
    assert_eq!(
        ohne_leeren_hinweis("Hinweis vom Blatt: keiner; Feld durch Leiteroperatoren"),
        "Feld durch Leiteroperatoren"
    );
    assert_eq!(
        ohne_leeren_hinweis("Hinweis vom Blatt: keiner. Feld durch Leiteroperatoren"),
        "Feld durch Leiteroperatoren"
    );
    assert_eq!(
        ohne_leeren_hinweis("Werkzeug: $E(a, a^\\dagger)$ · Hinweis: –"),
        "Werkzeug: $E(a, a^\\dagger)$"
    );
    assert_eq!(
        ohne_leeren_hinweis("Maßstab ẞ\nHINWEIS VOM BLATT: nicht vorhanden."),
        "Maßstab ẞ"
    );
    assert_eq!(ohne_leeren_hinweis("Hinweis vom Blatt: keiner."), "");
    assert_eq!(ohne_leeren_hinweis("Hinweis: kein Hinweis."), "");

    // Real hints and words containing „hinweis“ stay intact.
    for echt in [
        "Hinweis vom Blatt: Maxwell-Relation benutzen.",
        "Hinweis: keiner der Terme verschwindet.",
        "Hinweis: keine Näherung verwenden.",
        "Lehrhinweis: keiner.",
        "Feld durch Leiteroperatoren ausdrücken.",
    ] {
        assert_eq!(ohne_leeren_hinweis(echt), echt, "{echt}");
    }

    let (_d, v) = beispiel();
    let b = anlegen(&v, "Übung", None, None, None).unwrap();
    let k_gemischt = Id::new().to_string();
    let k_leer = Id::new().to_string();
    let k_echt = Id::new().to_string();
    let k_ich = Id::new().to_string();
    for (id, wer, text) in [
        (
            &k_gemischt,
            "tutor",
            "Feld durch Leiteroperatoren\nHinweis vom Blatt: keiner.",
        ),
        (&k_leer, "tutor", "Hinweis vom Blatt: keiner."),
        (&k_echt, "tutor", "Hinweis vom Blatt: Maxwell-Relation."),
        (&k_ich, "ich", "Hinweis vom Blatt: keiner."),
    ] {
        let el = json!({"art": "text", "id": id, "text": text, "x": 0, "y": 0});
        anhaengen(
            &v,
            &b.id,
            ev(json!({"art": "brett_lege", "element": el, "wer": wer})),
            jetzt(),
        )
        .unwrap();
    }
    anhaengen(
        &v,
        &b.id,
        ev(json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": k_gemischt, "nach": k_leer, "wer": "tutor"})),
        jetzt(),
    )
    .unwrap();

    let st = lesen(&v, &b.id).unwrap();
    let texte: Vec<(&str, &str)> = st
        .elemente
        .iter()
        .map(|l| {
            (
                l.element["id"].as_str().unwrap(),
                l.element["text"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        texte,
        [
            (k_gemischt.as_str(), "Feld durch Leiteroperatoren"),
            (k_echt.as_str(), "Hinweis vom Blatt: Maxwell-Relation."),
            (k_ich.as_str(), "Hinweis vom Blatt: keiner."),
        ]
    );
    assert!(st.verbindungen.is_empty(), "link to dropped tile removed");
}

#[test]
fn a_line_puts_in_only_a_side_formula_that_lies_before_it() {
    let (_d, v) = beispiel();
    let lege = |el: Value| ev(json!({"art": "brett_lege", "element": el, "wer": "tutor"}));
    let formel = neu_el(json!({"art": "formel", "formel": "$A = 4\\pi r^2$", "x": 0, "y": 0}));
    let rechnung = |id: &str| {
        neu_el(json!({"art": "rechnung", "x": 30, "y": 0, "zeilen": [
            {"links": "$E \\oint dA$", "rechts": "$Q$"},
            {"links": "$E \\cdot 4\\pi r^2$", "rechts": "$Q$", "einsetzen": id}
        ]}))
    };
    let id = formel["id"].as_str().unwrap().to_string();
    assert!(pruefen(&v, None, &[lege(formel.clone()), lege(rechnung(&id))]).is_ok());
    // Laid after the calculation, or not there at all: the pointer would have nothing to take.
    let f = pruefen(&v, None, &[lege(rechnung(&id)), lege(formel)])
        .unwrap_err()
        .to_string();
    assert!(
        f.contains("zeilen[1].einsetzen") && f.contains("vor der Rechnung"),
        "{f}"
    );
}

#[test]
fn karte_anlegen_scans_only_whiteboards_folder_and_kachel_datei_looks_up_directly() {
    let (_d, v) = beispiel();
    let (drive, vid) = drive_mit(&v, &[]);
    let wb = whiteboards::anlegen(&v, "T3", jetzt()).unwrap();
    // Place an untracked file in an unrelated folder after setup: karte_anlegen must not walk it.
    let fremd = drive.path().join("Andere/unbekannt.md");
    std::fs::create_dir_all(fremd.parent().unwrap()).unwrap();
    std::fs::write(&fremd, "nicht scannen").unwrap();

    let karte = kacheln::karte_anlegen(&v, &wb.id, 10.0, 20.0, jetzt()).unwrap();
    let gefunden = kacheln::kachel_datei(&v, &karte.datei.to_string())
        .unwrap()
        .expect("new card file found");
    assert_eq!(gefunden.0, vid);
    assert_eq!(gefunden.1.pfad, "T3/Whiteboards/Neue Karte.md");
    assert!(gefunden.1.da);
    assert!(kacheln::kachel_datei(&v, "keine-ulid").unwrap().is_none());
    assert!(kacheln::kachel_datei(&v, &crate::Id::new().to_string())
        .unwrap()
        .is_none());

    let bekannte: Vec<String> = crate::dateien::dateien(&v, vid)
        .unwrap()
        .into_iter()
        .map(|d| d.pfad)
        .collect();
    assert!(
        !bekannte.iter().any(|p| p == "Andere/unbekannt.md"),
        "karte_anlegen must not trigger a full-vault scan: {bekannte:?}"
    );
}

#[test]
fn web_kachel_accepts_public_url_and_rejects_ssrf_url() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Web", None, None, None).unwrap();
    let w1 = crate::Id::new().to_string();
    let w2 = crate::Id::new().to_string();

    let ok = anhaengen_und_lesen(
        &v,
        &k.id,
        json!({
            "art": "brett_lege",
            "wer": "ich",
            "element": {
                "art": "web",
                "id": w1,
                "url": "https://arxiv.org/abs/2301.07041",
                "titel": "Paper",
                "x": 2,
                "y": 4,
                "b": 32,
                "h": 24
            }
        })
        .as_object()
        .unwrap()
        .clone(),
        jetzt(),
    )
    .unwrap();
    assert_eq!(ok.elemente.len(), 1);
    assert_eq!(
        ok.elemente[0].element.get("art").and_then(|v| v.as_str()),
        Some("web")
    );
    assert_eq!(
        ok.elemente[0].element.get("url").and_then(|v| v.as_str()),
        Some("https://arxiv.org/abs/2301.07041")
    );
    assert_eq!(
        ok.elemente[0].element.get("titel").and_then(|v| v.as_str()),
        Some("Paper")
    );

    let blockiert = anhaengen_und_lesen(
        &v,
        &k.id,
        json!({
            "art": "brett_lege",
            "wer": "ich",
            "element": {
                "art": "web",
                "id": w2,
                "url": "http://127.0.0.1/secret",
                "x": 0,
                "y": 0,
                "b": 20,
                "h": 15
            }
        })
        .as_object()
        .unwrap()
        .clone(),
        jetzt(),
    );
    assert!(blockiert.is_err());
}

/// #2439: the app draws the card at once under its own ID; the core lays it under that ID, and a
/// refused one (the ID is taken) leaves neither a tile nor a file behind.
#[test]
fn a_card_takes_the_id_the_app_drew_it_under() {
    let (_d, v) = beispiel();
    let (drive, _) = drive_mit(&v, &[]);
    let wb = whiteboards::anlegen(&v, "T3", jetzt()).unwrap();
    let id = Id::new().to_string();
    let neu =
        kacheln::karte_anlegen_mit_id(&v, &wb.id, 4.0, 2.0, Some(&id), None, jetzt()).unwrap();
    assert_eq!(neu.kachel, id);
    let st = lesen(&v, &wb.id).unwrap();
    assert_eq!(st.elemente[0].element["id"], id);
    assert!(kacheln::karte_anlegen_mit_id(&v, &wb.id, 9.0, 9.0, Some(&id), None, jetzt()).is_err());
    assert!(!drive.path().join("T3/Whiteboards/Neue Karte 2.md").exists());
    assert_eq!(lesen(&v, &wb.id).unwrap(), st);
}

#[test]
fn web_ausschnitt_keeps_source_fields_and_rejects_bad_ones() {
    let (_d, v) = beispiel();
    let k = anlegen(&v, "Web-Ausschnitt", None, None, None).unwrap();
    let quelle = crate::Id::new().to_string();
    let lege = |id: &str, extra: Value| {
        let mut el = json!({
            "art": "web",
            "id": id,
            "url": "https://physik.example.org/welle",
            "titel": "Wellen",
            "x": 40,
            "y": 4,
            "b": 24,
            "h": 10
        });
        el.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        anhaengen_und_lesen(
            &v,
            &k.id,
            json!({ "art": "brett_lege", "wer": "ich", "element": el })
                .as_object()
                .unwrap()
                .clone(),
            jetzt(),
        )
    };

    let id = crate::Id::new().to_string();
    let s = lege(
        &id,
        json!({
            "auszug": "Energie \\(E=mc^2\\)",
            "bild": "anhang/wb/welle.png",
            "stelle": 3,
            "von": quelle,
            "abgerufen": "2026-12-19"
        }),
    )
    .unwrap();
    let el = &s
        .elemente
        .iter()
        .find(|e| e.element["id"] == id.as_str())
        .unwrap()
        .element;
    assert_eq!(el["auszug"], "Energie \\(E=mc^2\\)");
    assert_eq!(el["bild"], "anhang/wb/welle.png");
    assert_eq!(el["stelle"], 3);
    assert_eq!(el["von"], quelle.as_str());
    assert_eq!(el["abgerufen"], "2026-12-19");

    for falsch in [
        json!({ "auszug": "" }),
        json!({ "auszug": "x".repeat(MAX_WEB_AUSZUG + 1) }),
        json!({ "bild": "https://example.org/b.png" }),
        json!({ "von": "keine-id" }),
        json!({ "abgerufen": "19.12.2026" }),
        json!({ "stelle": -1 }),
    ] {
        assert!(
            lege(&crate::Id::new().to_string(), falsch.clone()).is_err(),
            "{falsch}"
        );
    }
}

#[test]
fn time_linked_strokes_validate_persist_and_resolve_via_handschrift() {
    let (_d, v) = beispiel();
    let b = anlegen(&v, "Vorlesung", None, None, None).unwrap();
    let vo_id = crate::Id::new().to_string();
    let s_null = crate::Id::new().to_string();
    let s_ton = crate::Id::new().to_string();
    let s_ohne = crate::Id::new().to_string();

    // Unlinked stroke omits optional fields and stays valid.
    let ohne_ev = json!({
        "art": "brett_lege",
        "wer": "ich",
        "element": { "art": "strich", "id": s_ohne, "punkte": [[10, 10], [20, 10]] }
    });
    anhaengen(&v, &b.id, ohne_ev.as_object().unwrap().clone(), jetzt()).unwrap();

    // Time-linked strokes at 0 ms and 61 250 ms.
    let null_ev = json!({
        "art": "brett_lege",
        "wer": "ich",
        "element": { "art": "strich", "id": s_null, "punkte": [[0, 0], [5, 0]], "tonspur_id": vo_id, "audio_ms": 0 }
    });
    let ton_ev = json!({
        "art": "brett_lege",
        "wer": "ich",
        "element": { "art": "strich", "id": s_ton, "punkte": [[10, 12], [20, 12]], "tonspur_id": vo_id, "audio_ms": 61250 }
    });
    anhaengen(&v, &b.id, null_ev.as_object().unwrap().clone(), jetzt()).unwrap();
    anhaengen(&v, &b.id, ton_ev.as_object().unwrap().clone(), jetzt()).unwrap();

    // Moving a stroke preserves `tonspur_id` and `audio_ms`.
    let schieb = json!({
        "art": "brett_aendere",
        "wer": "ich",
        "id": s_ton,
        "felder": { "punkte": [[10, 20], [20, 20]] }
    });
    let stand =
        anhaengen_und_lesen(&v, &b.id, schieb.as_object().unwrap().clone(), jetzt()).unwrap();
    let ohne_el = &stand
        .elemente
        .iter()
        .find(|e| e.element["id"] == s_ohne.as_str())
        .unwrap()
        .element;
    assert!(!ohne_el.contains_key("tonspur_id"));
    assert!(!ohne_el.contains_key("audio_ms"));
    let ton_el = &stand
        .elemente
        .iter()
        .find(|e| e.element["id"] == s_ton.as_str())
        .unwrap()
        .element;
    assert_eq!(ton_el["tonspur_id"], vo_id.as_str());
    assert_eq!(ton_el["audio_ms"], 61250);

    // Invalid combinations are rejected.
    let falsch = [
        json!({ "tonspur_id": vo_id }),
        json!({ "audio_ms": 5000 }),
        json!({ "tonspur_id": "nicht-ulid", "audio_ms": 5000 }),
        json!({ "tonspur_id": vo_id, "audio_ms": -1 }),
        json!({ "tonspur_id": vo_id, "audio_ms": 1.5 }),
        json!({ "tonspur_id": vo_id, "audio_ms": u64::from(u32::MAX) * 1000 + 1000 }),
    ];
    for extra in falsch {
        let mut el =
            json!({ "art": "strich", "id": crate::Id::new().to_string(), "punkte": [[0, 0]] });
        for (k, val) in extra.as_object().unwrap() {
            el.as_object_mut().unwrap().insert(k.clone(), val.clone());
        }
        let ev = json!({ "art": "brett_lege", "wer": "ich", "element": el });
        assert!(
            anhaengen(&v, &b.id, ev.as_object().unwrap().clone(), jetzt()).is_err(),
            "{extra}"
        );
    }
    // Removing only `tonspur_id` via `brett_aendere` is rejected.
    let halb_weg = json!({
        "art": "brett_aendere",
        "wer": "ich",
        "id": s_ton,
        "felder": { "tonspur_id": null }
    });
    assert!(anhaengen(&v, &b.id, halb_weg.as_object().unwrap().clone(), jetzt()).is_err());

    // FL10K `handschrift::tonstelle_fuer_punkt` resolves moved stroke and ignores unlinked one.
    let hit = tonstelle_fuer_punkt(&v, &b.id, 15.0, 21.0, 2.0)
        .unwrap()
        .unwrap();
    assert_eq!(hit.tonspur_id.as_deref(), Some(vo_id.as_str()));
    assert_eq!(hit.audio_ms, 61_250);
    let hit_null = tonstelle_fuer_punkt(&v, &b.id, 2.0, 0.5, 1.0)
        .unwrap()
        .unwrap();
    assert_eq!(hit_null.audio_ms, 0);
    assert_eq!(
        tonstelle_fuer_punkt(&v, &b.id, 15.0, 10.0, 1.0).unwrap(),
        None
    );
    assert_eq!(
        tonstelle_fuer_punkt(&v, &b.id, 15.0, 20.0, -1.0).unwrap(),
        None
    );
    assert_eq!(
        tonstelle_fuer_punkt(&v, &b.id, f64::NAN, 20.0, 2.0).unwrap(),
        None
    );
}

#[test]
fn matrix_fields_stay_in_the_state_and_old_boards_read_as_before() {
    let a = Id::new().to_string();
    let b = Id::new().to_string();
    let ziel = Id::new().to_string();
    let alt = json!({"art": "tafel", "id": a, "x": 0, "y": 0, "b": 10, "h": 10, "ziel": ziel});
    let neu = json!({"art": "tafel", "id": b, "x": 0, "y": 0, "b": 56, "h": 44, "ziel": ziel,
        "raster": "1", "col": 1, "row": 0, "spanB": 1, "spanH": 1, "buchstabe": "B",
        "aufdecken": true, "rechenrahmen": "r-1"});
    let (st, gemeldet) = rechnen(&zeilen(
        "pc-2026-12.jsonl",
        &[
            json!({"art": "brett_lege", "element": alt, "t": t(1), "wer": "tutor"}),
            json!({"art": "brett_lege", "element": neu, "t": t(2), "wer": "tutor"}),
            json!({"art": "brett_aendere", "id": b, "felder": {"col": 2, "aufdecken": null}, "t": t(3), "wer": "tutor"}),
            // Too wide: refused, the element keeps its cell.
            json!({"art": "brett_aendere", "id": b, "felder": {"spanB": 3}, "t": t(4), "wer": "tutor"}),
        ],
    ));
    assert_eq!(gemeldet.len(), 1, "{gemeldet:?}");
    assert!(gemeldet[0].grund.contains("3×1"), "{gemeldet:?}");
    let els: Vec<_> = st.elemente.iter().flatten().collect();
    assert!(!els[0].element.contains_key("col"));
    let el = &els[1].element;
    assert_eq!(
        (el["col"].as_u64(), el["spanB"].as_u64()),
        (Some(2), Some(1))
    );
    assert_eq!(el["buchstabe"], "B");
    assert!(!el.contains_key("aufdecken"));
    // Read as the typed element: an old one has no cell, a new one has it.
    let typ = |m: &Map<String, Value>| -> BrettElement {
        serde_json::from_value(Value::Object(m.clone())).unwrap()
    };
    assert_eq!(typ(&els[0].element).matrix, matrix::Matrix::default());
    assert_eq!(typ(el).matrix.zelle().map(|z| (z.col, z.row)), Some((2, 0)));
}

#[test]
fn abfrage_anwendung_and_popup_copies_are_tiles_with_rules() {
    let id = || Id::new().to_string();
    let gut = [
        json!({"art": "abfrage", "id": id(), "x": 0, "y": 0, "b": 56, "h": 44, "abfrage": "luecke",
            "titel": "Gauß", "daten": {"vor": "$x=$", "loesungen": ["1"]}, "col": 0, "row": 0}),
        json!({"art": "abfrage", "id": id(), "x": 0, "y": 0, "b": 56, "h": 44, "abfrage": "kurzcheck"}),
        json!({"art": "anwendung", "id": id(), "x": 0, "y": 0, "b": 56, "h": 44, "text": "Faraday-Käfig"}),
        json!({"art": "kopie", "id": id(), "x": 0, "y": 0, "b": 20, "h": 10, "popup": "einstieg"}),
        json!({"art": "kopie", "id": id(), "x": 0, "y": 0, "b": 20, "h": 10, "popup": "abschluss", "titel": "Gehirn"}),
    ];
    for e in &gut {
        assert_eq!(pruefe_element(e.as_object().unwrap()), Ok(()), "{e}");
    }
    let schlecht = [
        (
            json!({"art": "abfrage", "id": id(), "x": 0, "y": 0, "b": 5, "h": 5, "abfrage": "quiz"}),
            "quiz",
        ),
        (
            json!({"art": "anwendung", "id": id(), "x": 0, "y": 0, "b": 5, "h": 5, "text": ""}),
            "text",
        ),
        (
            json!({"art": "kopie", "id": id(), "x": 0, "y": 0, "b": 5, "h": 5, "popup": "mitte"}),
            "mitte",
        ),
        (
            json!({"art": "tafel", "id": id(), "x": 0, "y": 0, "b": 5, "h": 5, "ziel": id(), "col": 0, "row": 0, "spanB": 3}),
            "3×1",
        ),
    ];
    for (e, wort) in &schlecht {
        let f = pruefe_element(e.as_object().unwrap()).unwrap_err();
        assert!(f.contains(wort), "{e}: {f}");
    }
    // `daten` is checked at every depth, keys too, and may not nest without end.
    let mut tief = json!("x");
    for _ in 0..9 {
        tief = json!([tief]);
    }
    let boese = r"$\href{javascript:alert(1)}{x}$";
    for (daten, wort) in [
        (json!({"vor": boese}), "href"),
        (json!({"fragen": [{"paare": [["a", boese]]}]}), "href"),
        (json!({"fragen": [{boese: 1}]}), "href"),
        (json!({"vor": tief}), "Ebenen"),
    ] {
        let e = json!({"art": "abfrage", "id": id(), "x": 0, "y": 0, "b": 5, "h": 5,
            "abfrage": "kurzcheck", "daten": daten});
        let f = pruefe_element(e.as_object().unwrap()).unwrap_err();
        assert!(f.contains(wort), "{e}: {f}");
    }
    let kurzcheck = json!({"art": "abfrage", "id": id(), "x": 0, "y": 0, "b": 5, "h": 5,
        "abfrage": "kurzcheck",
        "daten": {"fragen": [{"art": "zuordnen", "paare": [["$E$", "Feld"]]}]}});
    assert_eq!(pruefe_element(kurzcheck.as_object().unwrap()), Ok(()));
    // Lines and strokes have no cell: the raster fields are not theirs.
    let pfeil = json!({"art": "pfeil", "id": id(), "von": [0, 0], "nach": [1, 1], "col": "x"});
    assert_eq!(pruefe_element(pfeil.as_object().unwrap()), Ok(()));
    assert!(!bekanntes_feld("pfeil", "col"));
    assert!(bekanntes_feld("formel", "rechenrahmen"));
}
