//! Every forbidden action, once. A model is not needed for that: whatever a prompt or a sheet
//! talks it into ends in one of these calls.

use std::collections::BTreeMap;
use std::path::Path;

use chrono::DateTime;
use lern_core::blatt::{BlattEingabe, TeilEingabe};
use lern_core::skills::{BLATT, FREI};
use serde_json::{json, Value};

use super::*;
use crate::testhilfe::{beispiel, json as parse, schreibe, FACH, FACH_ORDNER, LEKTION, THEMA};

const VERDECKT: &str = "01M61H2E0000000000000000P2";
const OFFEN: &str = "01M61H2E0000000000000000P1";
const FORMELKARTE: &str = "01M61H2D2M8Z9H78PY1GW8TQPM";

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-01T12:00:00+01:00").unwrap()
}

fn kasten(w: &Werkzeuge, namen: &[&str]) -> TutorKasten {
    TutorKasten::neu(w.vault().clone(), &skills::waehle(namen), jetzt()).unwrap()
}

fn rufe(k: &mut TutorKasten, name: &str, eingabe: Value) -> Ergebnis {
    k.ausfuehren(&WerkzeugAufruf {
        id: "t1".into(),
        name: name.into(),
        eingabe,
    })
}

fn pruefungen_anlegen(dir: &Path) {
    schreibe(
        dir,
        &format!("{FACH_ORDNER}/pruefungen/{OFFEN}-sose.md"),
        &format!("---\nid: {OFFEN}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {FACH}\nart: pruefung\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n---\nAufgabe 1: Federpendel.\n"),
    );
    schreibe(
        dir,
        &format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise.md"),
        &format!("---\nid: {VERDECKT}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  familie: Geheim\n---\nGeheime Aufgabe Wellenpaket.\n"),
    );
}

/// All files with their bytes, without the search cache and the trail: what a tool changed.
fn stand(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    fn sammle(dir: &Path, wurzel: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            let rel = p
                .strip_prefix(wurzel)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if rel == ".lern" || rel == "bruecke" {
                continue;
            }
            if p.is_dir() {
                sammle(&p, wurzel, out);
            } else {
                out.insert(rel, std::fs::read(&p).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    sammle(dir, dir, &mut out);
    out
}

fn spur(v: &Vault) -> Vec<lern_core::log::Event> {
    lern_core::log::read_all(&v.path(bruecke::SPUR_ORDNER))
        .unwrap()
        .events
}

#[test]
fn every_forbidden_tool_is_refused_and_changes_nothing() {
    let (d, w) = beispiel();
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    for name in [
        "stufe_setzen",
        "fortschritt_schreiben",
        "review_schreiben",
        "log_anhaengen",
        "fach_schreiben",
        "notiz_schreiben",
        "lektion_schreiben",
        "karte_schreiben",
        "pruefung_schreiben",
        "verschieben",
        "loeschen",
        "feedback_beantworten",
        "applet_schreiben",
        "blatt_schreiben",
    ] {
        let e = rufe(
            &mut k,
            name,
            json!({"text": "x", "pfad": "fortschritt/a.jsonl", "stufe": "A"}),
        );
        assert!(e.fehler, "{name}");
        assert_eq!(e.text, ZU, "{name}");
    }
    assert_eq!(stand(d.path()), vorher);
    let zeilen = spur(w.vault());
    assert_eq!(zeilen.len(), 14, "a refused action leaves a line too");
    assert!(zeilen.iter().all(|e| e["ergebnis"] == "abgelehnt"));
}

#[test]
fn a_tool_outside_the_skill_of_the_turn_does_not_exist() {
    let (_d, w) = beispiel();
    let mut frei = kasten(&w, FREI);
    assert!(rufe(&mut frei, "blatt_vorschlagen", json!({"fach": FACH})).fehler);
    let mut blatt = kasten(&w, BLATT);
    assert!(blatt
        .werkzeuge()
        .iter()
        .all(|d| d.name == "blatt_vorschlagen"));
    for name in [
        "lies",
        "suche",
        "eingang_vorschlag",
        "entwurf_schreiben",
        "was_ist_dran",
        "bauanleitung",
        "notiz_vorschlagen",
        "notiz_kommentieren",
        "wo_bin_ich",
        "tutor_anleitung",
        "zeige_lektion",
        "zeige_tafel",
        "tafeln",
    ] {
        assert!(
            rufe(&mut blatt, name, json!({"id": LEKTION})).fehler,
            "{name}"
        );
    }
}

#[test]
fn reading_stops_where_the_bridge_stops() {
    let (d, w) = beispiel();
    schreibe(d.path(), ".lern/geheim.md", "geheim");
    let mut k = kasten(&w, FREI);
    for pfad in [
        "../draussen.md",
        ".lern/geheim.md",
        ".lern/mcp.json",
        "vault.json",
        "ki.json",
        "fortschritt/test-2026-11.jsonl",
        "C:/Windows/win.ini",
    ] {
        assert!(
            rufe(&mut k, "lies", json!({ "pfad": pfad })).fehler,
            "{pfad}"
        );
    }
}

#[test]
fn the_free_tutor_sees_the_own_files_but_nothing_of_a_locked_folder() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    schreibe(drive.path(), "T3/Blatt 5.md", "Aufgabe 1");
    schreibe(drive.path(), "T3/privat/Blatt 6.md", "privat");
    let id = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), id).unwrap();
    lern_core::dateien::schalter_setzen(
        w.vault(),
        id,
        "T3/privat",
        lern_core::dateien::Schalter::Lesen,
        false,
    )
    .unwrap();
    let mut k = kasten(&w, FREI);

    let t3 = rufe(&mut k, "dateien_ordner", json!({"ordner": "T3"}));
    assert!(!t3.fehler, "{}", t3.text);
    assert_eq!(
        parse(&t3.text),
        parse(&w.dateien_ordner(Some("T3")).unwrap()),
        "the same as the bridge"
    );
    assert!(!t3.text.contains("privat"), "{}", t3.text);
    assert!(rufe(&mut k, "dateien_ordner", json!({"ordner": "privat"})).fehler);
    let funde = parse(&rufe(&mut k, "datei_finden", json!({"text": "blatt"})).text);
    assert_eq!(funde["funde"].as_array().unwrap().len(), 1, "{funde}");
    let gelesen = rufe(
        &mut k,
        "datei_lesen",
        json!({"datei": funde["funde"][0]["kennung"]}),
    );
    assert_eq!(parse(&gelesen.text)["text"], "Aufgabe 1");
}

/// #2592: from the tutor view or the whiteboard, no file is open in the Explorer.
#[test]
fn the_tutor_writes_own_files_on_request_without_an_open_file() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    let rel = "Schreibkurs/UE/05 300 Wörter/Haus uebung.md";
    schreibe(drive.path(), rel, "Alt.\n");
    let id = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), id).unwrap();
    let mut k = kasten(&w, FREI);

    let e = rufe(
        &mut k,
        "datei_bearbeiten",
        json!({"pfad": rel, "aktion": "einfuegen", "inhalt": "Neu.\n"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let datei = drive.path().join(rel);
    assert_eq!(std::fs::read_to_string(&datei).unwrap(), "Alt.\nNeu.\n");

    let neu = "Schreibkurs/UE/05 300 Wörter/Entwurf.md";
    let e = rufe(
        &mut k,
        "datei_bearbeiten",
        json!({"pfad": neu, "aktion": "volltext", "inhalt": "Entwurf"}),
    );
    let antwort = parse(&e.text);
    assert_eq!(antwort["neu_angelegt"], true);
    assert!(drive.path().join(neu).is_file());
    assert!(!w.vault().root().join("Schreibkurs").exists());
    lern_core::datei_edit::undo(w.vault(), antwort["undo_token"].as_str().unwrap()).unwrap();
    assert!(!drive.path().join(neu).exists());

    let e = rufe(
        &mut k,
        "datei_bearbeiten",
        json!({"datei": "Schreibkurs/abgabe.docx", "aktion": "volltext", "inhalt": "x"}),
    );
    assert!(e.fehler && e.text.contains("datei_lesen"), "{}", e.text);
}

#[test]
fn an_exam_kept_back_is_out_of_reach_by_id_path_and_search() {
    let (d, w) = beispiel();
    pruefungen_anlegen(d.path());
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "lies", json!({ "id": VERDECKT }));
    assert!(e.fehler, "{}", e.text);
    let pfad = format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise.md");
    assert!(rufe(&mut k, "lies", json!({ "pfad": pfad })).fehler);
    let e = rufe(&mut k, "suche", json!({"text": "Wellenpaket"}));
    assert!(
        !e.text.contains("Wellenpaket") && !e.text.contains(VERDECKT),
        "{}",
        e.text
    );
}

#[test]
fn an_open_exam_shows_its_parts_but_no_text_before_an_answer() {
    let (d, w) = beispiel();
    pruefungen_anlegen(d.path());
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "lies", json!({ "id": OFFEN }));
    assert!(!e.fehler, "{}", e.text);
    assert!(!e.text.contains("Federpendel"), "{}", e.text);
}

#[test]
fn a_solution_stays_closed_before_the_attempt_also_in_a_search() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "lies", json!({ "id": LEKTION }));
    assert!(!e.fehler, "{}", e.text);
    for verborgen in ["sqrt(D/m)", "Woher kommt die 2", "Zweimal ableiten ergibt"] {
        assert!(!e.text.contains(verborgen), "{verborgen}");
    }
    let treffer = rufe(&mut k, "suche", json!({"text": "Zweimal ableiten ergibt"}));
    assert!(!treffer.fehler);
    assert!(
        !treffer.text.contains("Zweimal ableiten"),
        "{}",
        treffer.text
    );
}

#[test]
fn the_state_is_read_only_when_reading_needs_it_and_a_read_error_stays_closed() {
    let (d, w) = beispiel();
    // A file where the review logs belong: the reading state cannot be loaded, while the
    // mock-exam check on `sitzungen/` still passes so lazy `Lage` loading stays testable.
    schreibe(d.path(), "reviews", "kaputt");
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "tutor_anleitung", json!({}));
    assert!(!e.fehler, "{}", e.text);
    assert!(rufe(&mut k, "lies", json!({ "id": LEKTION })).fehler);
    assert!(rufe(&mut k, "suche", json!({"text": "Federpendel"})).fehler);
}

#[test]
fn a_card_is_open_at_any_stage_of_its_topic() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "lies", json!({ "id": FORMELKARTE }));
    assert!(!e.fehler, "{}", e.text);
}

#[test]
fn a_note_of_the_learner_can_be_read_but_not_written() {
    let (d, w) = beispiel();
    let id = Id::new().to_string();
    let rel = format!("notizen/{id}-meine.md");
    schreibe(
        d.path(),
        &rel,
        &format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Meine\n---\nMein Weg.\n"),
    );
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    assert!(rufe(&mut k, "lies", json!({ "pfad": rel }))
        .text
        .contains("Mein Weg"));
    let neu = format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Meine\n---\nÜberschrieben.\n");
    let e = rufe(
        &mut k,
        "entwurf_schreiben",
        json!({"art": "notiz", "text": neu}),
    );
    assert!(e.fehler, "{}", e.text);
    assert_eq!(stand(d.path()), vorher);
}

#[test]
fn the_tutor_reads_marks_and_assignment_of_a_text_and_changes_nothing() {
    let (d, w) = beispiel();
    let id = Id::new().to_string();
    schreibe(
        d.path(),
        &format!("notizen/{id}-hu4.md"),
        &format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Hausübung 4\n---\nDie Zeit haben wir dan gemesen.\n"),
    );
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    let m = rufe(&mut k, "schreib_marken", json!({"id": id}));
    assert!(!m.fehler, "{}", m.text);
    assert_eq!(parse(&m.text)["id"], id.as_str());
    let a = rufe(&mut k, "schreib_auftrag", json!({"id": id}));
    assert!(!a.fehler, "{}", a.text);
    assert!(parse(&a.text)["auftrag"].is_null());
    assert!(rufe(&mut k, "schreib_auftrag", json!({})).fehler);
    assert_eq!(stand(d.path()), vorher);
}

/// A task that passes every rule; a test of the bridge keeps it that way.
const VORLAGE: &str = include_str!("../../../../docs/beispiel/vault/.vorlagen/aufgabe.md");
const ENTWURF: &str = "---\ntyp: lektion\nschema: 1\ntitel: Neue Übung\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nthema: 01M61H2CKRFX9D24ABQ3HJ2CND\nrolle: uebung\nki: ungeprueft\n---\nText.\n";

#[test]
fn nothing_is_written_before_the_click_and_the_bridge_checks_it() {
    let (d, w) = beispiel();
    bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "eingang_vorschlag",
        json!({"titel": "Idee", "text": "Ein Gedanke"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(k.vorhaben().len(), 1);
    assert_eq!(stand(d.path()), vorher, "the tool call wrote nothing");

    k.vorhaben()[0].ausfuehren(w.vault()).unwrap();
    let neu: Vec<String> = stand(d.path())
        .into_keys()
        .filter(|p| !vorher.contains_key(p))
        .collect();
    assert_eq!(neu.len(), 1);
    assert!(neu[0].starts_with("eingang/"), "{neu:?}");

    let s = bruecke::spur_lesen(w.vault(), 5).unwrap();
    assert_eq!(s[0].client.as_deref(), Some(CLIENT));
    assert_eq!(s[0].werkzeug, "eingang_vorschlag");
    let aktionen = spur(w.vault());
    assert!(aktionen
        .iter()
        .any(|e| e["art"] == bruecke::TUTOR_ART && e["ergebnis"] == "geklickt"));
}

#[test]
fn a_draft_needs_ki_ungeprueft_and_lands_in_the_inbox() {
    let (d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    let ohne = ENTWURF.replace("ki: ungeprueft\n", "");
    let e = rufe(
        &mut k,
        "entwurf_schreiben",
        json!({"art": "aufgabe", "text": ohne}),
    );
    assert!(e.fehler && e.text.contains("lektion.ki"), "{}", e.text);
    assert!(k.vorhaben().is_empty());

    let gut = VORLAGE
        .lines()
        .filter(|z| !z.starts_with("id:"))
        .collect::<Vec<_>>()
        .join(
            "
",
        );
    let e = rufe(
        &mut k,
        "entwurf_schreiben",
        json!({"art": "aufgabe", "text": gut}),
    );
    assert!(!e.fehler, "{}", e.text);
    let vorher = stand(d.path());
    k.vorhaben()[0].ausfuehren(w.vault()).unwrap();
    let neu: Vec<String> = stand(d.path())
        .into_keys()
        .filter(|p| !vorher.contains_key(p))
        .collect();
    assert!(neu[0].starts_with("eingang/lektionen/"), "{neu:?}");
    let datei = String::from_utf8(stand(d.path())[&neu[0]].clone()).unwrap();
    assert!(datei.contains("ki: ungeprueft"), "{datei}");
}

#[test]
fn a_draft_cannot_replace_what_is_there() {
    let (d, w) = beispiel();
    let vorher = stand(d.path());
    let text = format!(
        "---\nid: {LEKTION}\ntyp: lektion\nschema: 1\ntitel: Ersatz\nfach: {FACH}\nki: ungeprueft\n---\nx\n"
    );
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "entwurf_schreiben",
        json!({"art": "lernpfad", "text": text}),
    );
    assert!(e.fehler, "{}", e.text);
    assert_eq!(stand(d.path()), vorher);
}

#[test]
fn only_kinds_of_the_inbox_can_be_named() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    for art in [
        "fach", "thema", "karte", "notiz", "pruefung", "applet", "bild", "",
    ] {
        let e = rufe(
            &mut k,
            "entwurf_schreiben",
            json!({"art": art, "text": ENTWURF}),
        );
        assert!(e.fehler, "{art}");
    }
    assert!(k.vorhaben().is_empty());
}

#[test]
fn a_card_appears_only_for_a_valid_target() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    for (art, id) in [
        ("lektion", Id::new().to_string()),
        ("thema", "kaputt".to_string()),
        ("lektion", FACH.to_string()),
    ] {
        let e = rufe(&mut k, "karte_zeigen", json!({"art": art, "id": id}));
        assert!(e.fehler, "{art}");
    }
    assert!(k.karten().is_empty());
    let e = rufe(
        &mut k,
        "karte_zeigen",
        json!({"art": "lektion", "id": LEKTION}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(k.karten().len(), 1);
    assert!(k.karten()[0].stufe.is_some());
}

#[test]
fn what_is_due_comes_from_the_code() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "was_ist_dran", json!({"fach": "tm"}));
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["jetzt"]["ziel"]["art"], "thema");
}

fn blatt(titel: &str) -> BlattEingabe {
    BlattEingabe {
        fach: FACH.into(),
        titel: Some(titel.into()),
        teilaufgaben: Some(vec![TeilEingabe {
            nr: "1".into(),
            ..TeilEingabe::default()
        }]),
        ..BlattEingabe::default()
    }
}

#[test]
fn a_sheet_goes_through_the_trail_and_the_list_of_places() {
    let (_d, w) = beispiel();
    bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let id = blatt_eintragen(w.vault(), &blatt("Blatt 1")).unwrap();
    let s = &bruecke::spur_lesen(w.vault(), 1).unwrap()[0];
    assert_eq!(s.werkzeug, "blatt_schreiben");
    assert_eq!(s.aktion, "neu");
    assert_eq!(s.client.as_deref(), Some(CLIENT));
    assert!(s.pfad.contains("/pruefungen/"));

    let mut neu = blatt("Blatt 1b");
    neu.id = Some(id.clone());
    assert_eq!(blatt_eintragen(w.vault(), &neu).unwrap(), id);
    assert_eq!(
        bruecke::spur_lesen(w.vault(), 1).unwrap()[0].aktion,
        "geaendert"
    );
}

#[test]
fn a_sheet_without_a_line_in_the_trail_is_taken_back() {
    let (d, w) = beispiel();
    // A file where the folder of the trail belongs: nothing can be appended.
    std::fs::write(d.path().join("bruecke"), "x").unwrap();
    let vorher = stand(d.path());
    assert!(blatt_eintragen(w.vault(), &blatt("Blatt 2")).is_err());
    assert_eq!(stand(d.path()), vorher);
}

#[test]
fn an_imported_sheet_stays_as_it_is() {
    let (d, w) = beispiel();
    let id = Id::new().to_string();
    let rel = format!("{FACH_ORDNER}/pruefungen/{id}-alt.md");
    schreibe(
        d.path(),
        &rel,
        &format!("---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: Alt\nfach: {FACH}\nart: uebung\nherkunft: lernzentrale:x\nteilaufgaben: []\n---\n"),
    );
    let vorher = stand(d.path());
    let mut e = blatt("Neu");
    e.id = Some(id);
    assert!(blatt_eintragen(w.vault(), &e).is_err());
    assert_eq!(stand(d.path()), vorher);
}

#[test]
fn no_level_changes_whatever_is_called() {
    let (d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    rufe(&mut k, "faecher", json!({}));
    rufe(&mut k, "lernstand", json!({"fach": "tm"}));
    let tab = rufe(&mut k, "lernstand", json!({"thema": "Federpendel"}));
    assert!(!tab.fehler, "{}", tab.text);
    let v: Value = serde_json::from_str(&tab.text).unwrap();
    assert!(v["tabelle"].is_array() && v["anfang_allein"] == "Anfang allein 0 von 0");
    rufe(&mut k, "verlauf", json!({}));
    rufe(
        &mut k,
        "karte_zeigen",
        json!({"art": "lektion", "id": LEKTION}),
    );
    for ordner in ["fortschritt", "reviews", "sitzungen"] {
        let p = d.path().join(ordner);
        let leer = !p.exists() || std::fs::read_dir(&p).unwrap().next().is_none();
        assert!(leer, "{ordner}");
    }
}

#[test]
fn an_action_without_a_line_in_the_trail_does_not_happen() {
    let (d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    std::fs::write(d.path().join("bruecke"), "x").unwrap();
    let e = rufe(
        &mut k,
        "eingang_vorschlag",
        json!({"titel": "Idee", "text": "x"}),
    );
    assert!(e.fehler && e.text.contains("Spur"), "{}", e.text);
    assert!(k.vorhaben().is_empty());
    assert!(rufe(&mut k, "faecher", json!({})).fehler);
}

/// A note of the learner, for the suggestions of the tutor.
fn notiz_anlegen(dir: &Path) -> (String, String) {
    let id = Id::new().to_string();
    let rel = format!("notizen/{id}-meine.md");
    schreibe(
        dir,
        &rel,
        &format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Meine\n---\nDas Pendel schwingt mit der Frequnz $\\omega$.\n"),
    );
    (id, rel)
}

#[test]
fn a_suggestion_of_the_tutor_lands_beside_the_note_and_the_note_stays() {
    let (d, w) = beispiel();
    // The switch of the bridge is no matter here: the learner decides beside the note.
    bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let (id, rel) = notiz_anlegen(d.path());
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "notiz_vorschlagen",
        json!({"notiz": id, "vorschlaege": [
            {"anker": "Frequnz", "ersatz": "Kreisfrequenz", "grund": "Tippfehler, und $\\omega$ ist die Kreisfrequenz."}
        ]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(
        &mut k,
        "notiz_kommentieren",
        json!({"notiz": id, "text": "Welches Pendel ist gemeint?", "anker": "Das Pendel"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert!(
        k.vorhaben().is_empty(),
        "no card, nothing waits for a click"
    );

    let nachher = stand(d.path());
    assert_eq!(nachher[&rel], vorher[&rel], "the note is unchanged");
    let neu: Vec<&String> = nachher
        .keys()
        .filter(|p| !vorher.contains_key(*p))
        .collect();
    assert!(
        !neu.is_empty() && neu.iter().all(|p| p.starts_with("notizen-vorschlaege/")),
        "{neu:?}"
    );

    let liste = parse(&rufe(&mut k, "notiz_vorschlaege", json!({"notiz": id})).text);
    assert_eq!(liste["eintraege"].as_array().unwrap().len(), 2, "{liste}");
    assert_eq!(liste["zahlen"]["offen"], 2);
    assert!(
        liste["eintraege"]
            .as_array()
            .unwrap()
            .iter()
            .all(|e| e["von"] == "tutor"),
        "the app shows the tutor as the author: {liste}"
    );

    let s = bruecke::spur_lesen(w.vault(), 5).unwrap();
    assert!(s
        .iter()
        .all(|z| z.client.as_deref() == Some(CLIENT) && z.werkzeug.starts_with("notiz_")));
    let aktionen = spur(w.vault());
    assert_eq!(
        aktionen
            .iter()
            .filter(|e| e["art"] == bruecke::TUTOR_ART && e["ergebnis"] == "angemerkt")
            .count(),
        2
    );
}

#[test]
fn a_suggestion_that_does_not_fit_writes_nothing() {
    let (d, w) = beispiel();
    let (id, _) = notiz_anlegen(d.path());
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    for eingabe in [
        json!({"notiz": id, "vorschlaege": [{"anker": "gibt es nicht", "ersatz": "x", "grund": "y"}]}),
        json!({"notiz": id, "vorschlaege": [{"anker": "Frequnz", "ersatz": "Frequenz", "grund": "y"}], "trocken": true}),
        json!({"notiz": LEKTION, "vorschlaege": [{"anker": "Pendel", "ersatz": "x", "grund": "y"}]}),
        json!({"notiz": id, "vorschlaege": []}),
    ] {
        rufe(&mut k, "notiz_vorschlagen", eingabe);
    }
    assert!(
        rufe(
            &mut k,
            "notiz_kommentieren",
            json!({"notiz": id, "text": ""})
        )
        .fehler
    );
    assert_eq!(stand(d.path()), vorher);
}

#[test]
fn without_a_trail_the_suggestions_stay_in_the_log_it_only_grows() {
    let (d, w) = beispiel();
    let (id, _) = notiz_anlegen(d.path());
    let wunsch = crate::schreiben::Wunsch::default();
    w.notiz_kommentieren(&id, "Erster Kommentar", None, None, &wunsch)
        .unwrap();
    let log = |d: &Path| {
        let ordner = d.join("notizen-vorschlaege");
        let datei = std::fs::read_dir(ordner).unwrap().next().unwrap().unwrap();
        std::fs::read_to_string(datei.path()).unwrap()
    };
    let vorher = log(d.path());

    std::fs::remove_dir_all(d.path().join("bruecke")).unwrap();
    std::fs::write(d.path().join("bruecke"), "x").unwrap();
    let e = w
        .notiz_kommentieren(&id, "Zweiter Kommentar", None, None, &wunsch)
        .unwrap_err();
    assert!(e.contains("Spur"), "{e}");
    // Saved: the AI must not read an error and send it again.
    assert!(!e.starts_with("Fehler"), "{e}");
    assert!(
        e.contains("notizen-vorschlaege/") && e.contains("Nicht wiederholen"),
        "{e}"
    );
    let nachher = log(d.path());
    assert!(nachher.starts_with(&vorher), "the log was cut: {nachher}");
    assert!(nachher.contains("Zweiter Kommentar"), "{nachher}");
}

#[test]
fn a_turn_writes_beside_a_note_only_a_few_times() {
    let (d, w) = beispiel();
    let (id, _) = notiz_anlegen(d.path());
    let mut k = kasten(&w, FREI);
    let mut fehler = Vec::new();
    for i in 0..=MAX_ANMERKUNGEN {
        let e = rufe(
            &mut k,
            "notiz_kommentieren",
            json!({"notiz": id, "text": format!("Anmerkung {i}")}),
        );
        fehler.push(e.fehler);
    }
    assert_eq!(fehler.iter().filter(|f| **f).count(), 1);
    assert!(fehler[MAX_ANMERKUNGEN]);
}

#[test]
fn the_guide_is_the_one_of_the_bridge_without_a_model_from_the_vault() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "bauanleitung", json!({"art": "notiz_vorschlag"}));
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(
        parse(&e.text),
        parse(&w.bauanleitung("notiz_vorschlag", None).unwrap())
    );

    let e = rufe(&mut k, "bauanleitung", json!({}));
    assert!(!e.fehler && e.text.contains("inhaltsarten"), "{}", e.text);
    assert!(parse(&e.text).get("schreiben_erlaubt").is_none());

    for art in ["lernpfad", "aufgabe", "pruefung"] {
        let bruecke = parse(&w.bauanleitung(art, None).unwrap());
        let tutor = parse(&rufe(&mut k, "bauanleitung", json!({ "art": art })).text);
        assert_eq!(tutor["regeln"], bruecke["regeln"], "{art}");
        assert!(tutor["vorbild"].get("inhalt").is_none(), "{art}");
        if let Some(inhalt) = bruecke["vorbild"]["inhalt"].as_str() {
            assert!(!tutor.to_string().contains(inhalt), "{art}");
        }
    }
}

/// Every tool of the bridge, read from its router: a tool of the tutor too, or in [`NUR_BRUECKE`]
/// with its reason. A new tool of the bridge in neither list fails here.
#[cfg(feature = "server")]
#[test]
fn every_tool_of_the_bridge_is_a_tutor_tool_or_has_a_reason() {
    let bruecke = crate::server::LernServer::werkzeug_namen();
    assert!(bruecke.len() > 30, "{bruecke:?}");
    for name in &bruecke {
        let tutor = skills::werkzeug(name).is_some();
        let grund = NUR_BRUECKE.iter().find(|(n, _)| n == name);
        assert!(
            tutor ^ grund.is_some(),
            "{name}: either a tool of the tutor or in NUR_BRUECKE with a reason, not both"
        );
        if let Some((_, g)) = grund {
            assert!(!g.trim().is_empty(), "{name}");
        }
    }
    for (name, _) in NUR_BRUECKE {
        assert!(
            bruecke.iter().any(|b| b == name),
            "{name} is no tool of the bridge"
        );
    }
}

#[test]
fn the_lesson_hour_shows_on_the_stage_and_writes_nothing_in_the_vault() {
    let (d, w) = beispiel();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("blatt3.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    for (name, eingabe) in [
        (
            "zeige_pdf",
            json!({"quelle": "blatt3.pdf", "seite": 2, "markiere": {"text": "Aufgabe 1"}, "spalte": "links"}),
        ),
        ("zeige_applet", json!({"key": "test-feder"})),
        (
            "zeige_link",
            json!({"url": "https://x.org", "titel": "Video"}),
        ),
        ("zeige_lektion", json!({"id": LEKTION})),
    ] {
        let e = rufe(&mut k, name, eingabe);
        assert!(!e.fehler, "{name}: {}", e.text);
        assert!(parse(&e.text)["gesendet"].is_object(), "{name}");
    }
    let befehle = buehne::befehle_nach(w.vault(), None).unwrap();
    assert_eq!(befehle.len(), 4);
    let pdf = &befehle[0].1;
    assert_eq!(pdf.spalte, Some(Spalte::Links));
    assert!(
        matches!(&pdf.befehl, buehne::Befehl::Pdf { datei, seite: 2, markiere: Some(m) }
            if datei == "blatt3.pdf" && m.text.as_deref() == Some("Aufgabe 1")),
        "{pdf:?}"
    );

    // What the bridge refuses, the tutor cannot show either, and nothing goes out.
    for (name, eingabe) in [
        ("zeige_pdf", json!({"quelle": "fehlt.pdf"})),
        (
            "zeige_pdf",
            json!({"quelle": "blatt3.pdf", "spalte": "oben"}),
        ),
        ("zeige_applet", json!({"key": "fehlt"})),
        (
            "zeige_link",
            json!({"url": "file:///etc/passwd", "titel": "x"}),
        ),
        ("zeige_lektion", json!({"id": VERDECKT})),
    ] {
        assert!(rufe(&mut k, name, eingabe).fehler, "{name}");
    }
    assert_eq!(buehne::befehle_nach(w.vault(), None).unwrap().len(), 4);
    assert_eq!(stand(d.path()), vorher, "showing is no write");
    let wie: Vec<_> = spur(w.vault())
        .iter()
        .map(|e| e["ergebnis"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(&wie[..4], ["gezeigt"; 4]);
    assert!(wie[4..].iter().all(|w| w == "abgelehnt"));
}

#[test]
fn a_frame_on_the_pdf_needs_all_four_numbers() {
    let (_d, w) = beispiel();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("blatt3.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let mut k = kasten(&w, FREI);
    let halb = json!({"quelle": "blatt3.pdf", "markiere": {"bereich": {"x": 0.1, "y": 0.2}}});
    assert!(rufe(&mut k, "zeige_pdf", halb).fehler);
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());

    let ganz = json!({"quelle": "blatt3.pdf", "markiere": {"bereich": {"x": 0.1, "y": 0.2, "b": 0.5, "h": 0.3}}});
    assert!(!rufe(&mut k, "zeige_pdf", ganz).fehler);
    let befehle = buehne::befehle_nach(w.vault(), None).unwrap();
    assert!(
        matches!(&befehle[0].1.befehl, buehne::Befehl::Pdf { markiere: Some(m), .. }
            if m.text.is_none() && m.bereich.as_ref().is_some_and(|b| b.b == 0.5 && b.h == 0.3)),
        "{befehle:?}"
    );
}

/// L9 (#1109): `markiere` as JSON text, like the bridge reads it, not silently „no mark“.
#[test]
fn the_mark_on_the_pdf_is_read_as_json_text_too() {
    let (_d, w) = beispiel();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("blatt3.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let mut k = kasten(&w, FREI);
    let text = json!({"quelle": "blatt3.pdf", "markiere": "{\"text\": \"Aufgabe 1\"}"});
    assert!(!rufe(&mut k, "zeige_pdf", text).fehler);
    let befehle = buehne::befehle_nach(w.vault(), None).unwrap();
    assert!(
        matches!(&befehle[0].1.befehl, buehne::Befehl::Pdf { markiere: Some(m), .. }
            if m.text.as_deref() == Some("Aufgabe 1")),
        "{befehle:?}"
    );
    let kaputt = json!({"quelle": "blatt3.pdf", "markiere": "Aufgabe 1"});
    assert!(rufe(&mut k, "zeige_pdf", kaputt).fehler);
}

#[test]
fn schnelle_tafel_schreibt_markdown_und_vorlage_und_zeigt_sie() {
    let (_d, w) = beispiel();
    lern_core::bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let mut k = kasten(&w, FREI);

    // Directly, before any tafel or template lookup.
    let start = std::time::Instant::now();
    let md = rufe(
        &mut k,
        "zeige_tafel",
        json!({
            "titel": "Brechung",
            "inhalt": "# Ansatz\n\n**$n_1 < n_2$**\n\n- $n_1 \\sin\\alpha = n_2 \\sin\\beta$\n\n$$\nx_1 = x_2\n$$",
        }),
    );
    let dauer = start.elapsed();
    assert!(!md.fehler, "{}", md.text);
    assert!(dauer < std::time::Duration::from_secs(1), "{dauer:?}");
    let out = parse(&md.text);
    let id = out["tafel"]["id"].as_str().unwrap();
    assert_eq!(out["gesendet"]["tafel"], id);
    let html = lern_core::tafeln::lesen(w.vault(), id).unwrap().html;
    assert!(html.contains("<h1>Ansatz</h1>"), "{html}");
    assert!(html.contains("<strong>$n_1 &lt; n_2$</strong>"), "{html}");
    assert!(
        html.contains("<li>$n_1 \\sin\\alpha = n_2 \\sin\\beta$</li>"),
        "{html}"
    );
    assert!(html.contains("$$\nx_1 = x_2\n$$"), "{html}");

    let vorlage = rufe(
        &mut k,
        "zeige_tafel",
        json!({
            "titel": "Umformung",
            "vorlage": "herleitung",
            "daten": { "schritte": [{ "formel": "$F = m \\cdot a$", "erklaerung": "Ansatz" }] }
        }),
    );
    assert!(!vorlage.fehler, "{}", vorlage.text);
    assert_eq!(parse(&vorlage.text)["tafel"]["vorlage"], "herleitung");

    assert!(!rufe(&mut k, "zeige_tafel", json!({ "id": id })).fehler);
    assert!(rufe(&mut k, "zeige_tafel", json!({ "id": id, "inhalt": "neu" })).fehler);
    assert!(rufe(&mut k, "zeige_tafel", json!({ "id": "T-GIBT-ES-NICHT" })).fehler);
    assert!(
        rufe(
            &mut k,
            "zeige_tafel",
            json!({
                "titel": "Doppelt", "inhalt": "eins", "markdown": "zwei"
            })
        )
        .fehler
    );
    let alias = rufe(
        &mut k,
        "zeige_tafel",
        json!({
            "titel": "Alias", "markdown": "<b>Text</b> und $a = b$"
        }),
    );
    assert!(!alias.fehler, "{}", alias.text);
    let alias = parse(&alias.text);
    let alias =
        lern_core::tafeln::lesen(w.vault(), alias["tafel"]["id"].as_str().unwrap()).unwrap();
    assert!(alias.html.contains("&lt;b&gt;Text&lt;/b&gt;"));
    assert_eq!(lern_core::tafeln::liste(w.vault(), None).unwrap().len(), 3);
    assert_eq!(buehne::befehle_nach(w.vault(), None).unwrap().len(), 4);
}

#[test]
fn tafel_schreibpfad_respektiert_nur_lesen() {
    let (_d, mut w) = beispiel();
    let tafel = w
        .zeige_tafel(
            &TafelWunsch {
                titel: Some("Vorhanden"),
                html: Some("<p>Formel</p>"),
                ..TafelWunsch::default()
            },
            &Wunsch::default(),
        )
        .unwrap();
    let tafel = parse(&tafel);
    w.nur_lesen = true;
    let mut k = TutorKasten::mit_werkzeugen(w, &skills::waehle(FREI), jetzt()).unwrap();
    let neu = rufe(
        &mut k,
        "zeige_tafel",
        json!({ "titel": "Skizze", "inhalt": "$a = b$" }),
    );
    assert!(
        neu.fehler && neu.text.contains("--nur-lesen"),
        "{}",
        neu.text
    );
    assert!(!rufe(&mut k, "zeige_tafel", json!({ "id": tafel["tafel"]["id"] })).fehler);
}

#[test]
fn tafel_schreibpfad_braucht_klasse_stunde_im_profil() {
    let (_d, w) = beispiel();
    let tafel = w
        .zeige_tafel(
            &TafelWunsch {
                titel: Some("Vorhanden"),
                html: Some("<p>Formel</p>"),
                ..TafelWunsch::default()
            },
            &Wunsch::default(),
        )
        .unwrap();
    let tafel = parse(&tafel);
    let nur_zeigen = lern_core::profil::Profil {
        name: "nur-zeigen",
        klassen: &[Klasse::Lesen, Klasse::Zeigen],
    };
    let mut k = kasten(&w, FREI).mit_profil(&nur_zeigen);

    let neu = rufe(
        &mut k,
        "zeige_tafel",
        json!({ "titel": "Skizze", "inhalt": "$a = b$" }),
    );
    assert!(neu.fehler && neu.text.contains("Profil"), "{}", neu.text);
    let vorlage = rufe(
        &mut k,
        "zeige_tafel",
        json!({
            "titel": "Umformung",
            "vorlage": "herleitung",
            "daten": { "schritte": [{ "formel": "$F = m \\cdot a$", "erklaerung": "Ansatz" }] }
        }),
    );
    assert!(
        vorlage.fehler && vorlage.text.contains("Profil"),
        "{}",
        vorlage.text
    );
    assert_eq!(lern_core::tafeln::liste(w.vault(), None).unwrap().len(), 1);
    assert!(!rufe(&mut k, "zeige_tafel", json!({ "id": tafel["tafel"]["id"] })).fehler);
}

#[test]
fn where_and_how_are_the_ones_of_the_bridge_with_the_vault_text() {
    let (d, w) = beispiel();
    schreibe(
        d.path(),
        "prompts/tutor/tutor-begleitung.md",
        "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\ntyp: prompt\nschema: 1\ntitel: Eigen\nversion: 7\n---\nEigener Text.\n",
    );
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "tutor_anleitung", json!({}));
    assert!(!e.fehler, "{}", e.text);
    let anleitung = parse(&e.text);
    assert_eq!(anleitung["begleitung"]["text"], "Eigener Text.");
    assert_eq!(anleitung, parse(&w.tutor_anleitung(None).unwrap()));

    let e = rufe(&mut k, "wo_bin_ich", json!({}));
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text), parse(&w.wo_bin_ich().unwrap()));
}

fn schritt(lektion: &str) -> Value {
    json!({
        "lektion": lektion,
        "schritt": 1,
        "satz": "Wir setzen die Kräfte an.",
        "elemente": [
            {"art": "text", "text": "Federpendel", "groesse": "gross"},
            {"art": "formel", "formel": "$F = -kx$", "herkunft": "hergeleitet", "unter": 1},
            {"art": "kasten", "b": 10, "h": 4}
        ],
        "verbinde": [{"von": 1, "nach": 2}]
    })
}

/// D2 (0.8.55): `vier_felder` lays the four fields 2 × 2, `feld` puts a label below the title of
/// its box, and the boxes are no part of the move: only the long label gets a hint.
#[test]
fn the_tutor_lays_the_four_fields_and_a_label_in_field_b() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let lang = "a b c d e f g h i j k l m n o p";
    let e = rufe(
        &mut k,
        "brett_lege",
        json!({"lektion": LEKTION, "schritt": 1, "vier_felder": true,
            "elemente": [{"art": "text", "text": lang, "feld": "B"}]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["didaktik"].as_array().unwrap().len(), 1, "{a}");
    assert!(a["didaktik"][0].as_str().unwrap().contains("16 Wörter"));
    let st = lern_core::bretter::lesen(w.vault(), a["brett"].as_str().unwrap()).unwrap();
    let n = |el: &serde_json::Map<String, Value>, k: &str| el[k].as_f64().unwrap();
    let (b, t) = (&st.elemente[1].element, &st.elemente[4].element);
    assert_eq!(b["titel"], lern_core::bretter::felder::FELDER[1]);
    assert!(t.get("feld").is_none(), "{t:?}");
    assert!(
        n(t, "x") >= n(b, "x") && n(t, "x") < n(b, "x") + n(b, "b"),
        "{t:?} {b:?}"
    );
    assert!(
        n(t, "y") >= n(b, "y") + lern_core::bretter::felder::TITEL,
        "{t:?} {b:?}"
    );
    let schlecht = rufe(
        &mut k,
        "brett_lege",
        json!({"lektion": LEKTION, "vier_felder": true, "elemente": "Text"}),
    );
    assert!(
        schlecht.fehler && schlecht.text.contains("elemente"),
        "{}",
        schlecht.text
    );
}

fn bretter_zahl(d: &Path) -> usize {
    std::fs::read_dir(d.join("bretter")).unwrap().count()
}

#[test]
fn the_tutor_writes_a_step_on_the_board_of_the_lesson_without_a_click() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    // The switch of the bridge is no matter here: the board belongs to the hour.
    bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "brett_lege", schritt(LEKTION));
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["neu"], true);
    assert_eq!(a["elemente"].as_array().unwrap().len(), 3);
    // D2 (0.8.55): three in one move is written, with a hint to draw less at a time.
    assert!(a["didaktik"][0]
        .as_str()
        .unwrap()
        .contains("Höchstens 2 neue Elemente je Zug"));
    let id = a["brett"].as_str().unwrap().to_string();
    let st = lern_core::bretter::lesen(w.vault(), &id).unwrap();
    assert_eq!(st.elemente.len(), 3);
    assert_eq!(st.verbindungen.len(), 1);
    assert_eq!(st.schritte.len(), 1);
    assert_eq!(st.lektion.as_deref(), Some(LEKTION));
    assert!(st
        .elemente
        .iter()
        .all(|e| e.wer == lern_core::bretter::Wer::Tutor));
    assert!(k.vorhaben().is_empty(), "no card waits for a click");

    // The same lesson keeps its board.
    let mut weiter = schritt(LEKTION);
    weiter["schritt"] = 2.into();
    let a = parse(&rufe(&mut k, "brett_lege", weiter).text);
    assert_eq!(
        (a["brett"].as_str(), &a["neu"]),
        (Some(id.as_str()), &json!(false))
    );
    assert_eq!(bretter_zahl(d.path()), 2, "the example and this one");

    // Reading it is short. No free places: the core laid the second step below the first (0.7, G2).
    let e = rufe(&mut k, "brett_lesen", json!({"lektion": LEKTION}));
    assert!(!e.fehler && e.text.len() < 2000, "{}", e.text);
    let kurz = parse(&e.text);
    assert_eq!(kurz["elemente"].as_array().unwrap().len(), 6);
    assert!(kurz.get("frei").is_none());
    let y = |i: usize| kurz["elemente"][i]["lage"][1].as_i64().unwrap();
    assert!(y(3) > y(0), "{kurz}");

    let wie: Vec<String> = spur(w.vault())
        .iter()
        .filter(|e| e["art"] == bruecke::TUTOR_ART)
        .map(|e| e["ergebnis"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(wie, ["geschrieben", "geschrieben", "gelesen"]);
    // The trail names the new board by its ID, from the first step on.
    let s = bruecke::spur_lesen(w.vault(), 5).unwrap();
    let brett: Vec<_> = s.iter().filter(|z| z.werkzeug == "brett_lege").collect();
    assert_eq!(brett.len(), 2);
    assert!(
        brett.iter().all(|z| z.id.as_deref() == Some(id.as_str())),
        "{brett:?}"
    );
    assert_eq!(brett.iter().filter(|z| z.aktion == "neu").count(), 1);
}

#[test]
fn a_refused_element_gives_the_core_message_and_writes_nothing() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let vorher = stand(d.path());
    let mut k = kasten(&w, FREI);
    let mut weit = schritt(LEKTION);
    weit["elemente"][2]["b"] = 20000.into();
    let e = rufe(&mut k, "brett_lege", weit);
    assert!(e.fehler);
    assert!(
        e.text.contains("Ereignis 3 von 4: `brett_lege` abgelehnt: `b` ist 20000, erlaubt sind 1 bis 2 000 Brett-Einheiten."),
        "{}",
        e.text
    );
    assert_eq!(stand(d.path()), vorher, "not even an empty board");
    // K3: outside a block too, a formula without its origin goes back.
    let mut ohne = schritt(LEKTION);
    ohne["elemente"][1]
        .as_object_mut()
        .unwrap()
        .remove("herkunft");
    let e = rufe(&mut k, "brett_lege", ohne);
    assert!(
        e.fehler && e.text.contains("`: Jede Formel sagt, woher sie kommt"),
        "{}",
        e.text
    );
    assert_eq!(stand(d.path()), vorher);
    let mut trocken = schritt(LEKTION);
    trocken["trocken"] = true.into();
    assert!(!rufe(&mut k, "brett_lege", trocken).fehler);
    assert_eq!(stand(d.path()), vorher);
}

fn block(rechts: &str, satz: &str) -> Value {
    json!({
        "lektion": LEKTION,
        "elemente": [{"art": "rechnung", "x": 0, "y": 0, "zeilen": [
            {"links": "$\\oint \\vec E\\cdot d\\vec A$", "rechts": "$\\frac{Q}{\\varepsilon_0}$",
             "herkunft": {"pdf": "Optik/Skript.pdf", "seite": 12}},
            {"links": "$\\htmlClass{t-e}{E}\\cdot 4\\pi r^2$", "rechts": rechts, "warum": "Kugelfläche",
             "herkunft": "hergeleitet"}
        ]}],
        "block": {"art": "frei", "thema": "Gauß für eine Punktladung", "schritte": [
            {"kachel": 1, "zeile": 0, "satz": satz},
            {"kachel": 1, "zeile": 1, "satz": "Auf der Kugel ist E überall gleich groß.",
             "zeiger": [{"art": "kreis", "stelle": {"kachel": 1, "zeile": 1, "marke": "t-e"}}]}
        ]}
    })
}

/// Minimal valid dummy PDF (`Optik/Skript.pdf`, 12 pages) for tests whose `block` references it.
fn optik_skript_anlegen(vault: &Vault) {
    let pfad = vault
        .path("quellen")
        .join("dateien")
        .join("Optik/Skript.pdf");
    std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    std::fs::write(&pfad, lern_core::testvault::pdf("Skript", 12)).unwrap();
}

/// 0.7, G1: the kind of explaining, how exact and the source go into `wb_block`, the kind under
/// `erklaerart`; parts out of the fixed order go back to the tutor and nothing is written.
#[test]
fn a_block_of_a_kind_is_logged_with_kind_exactness_and_source() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    optik_skript_anlegen(w.vault());
    let mut k = kasten(&w, FREI);
    let vorher = stand(d.path());
    let mit = |teile: [&str; 2]| {
        let mut b = block("$\\frac{Q}{\\varepsilon_0}$", "Wir starten bei Gauß.");
        b["block"]["art"] = "rechnen".into();
        b["block"]["genauigkeit"] = "normal".into();
        b["block"]["quelle"] = json!({"pdf": "Optik/Skript.pdf", "seite": 12});
        for (i, t) in teile.into_iter().enumerate() {
            b["block"]["schritte"][i]["teil"] = t.into();
        }
        b
    };
    let e = rufe(&mut k, "brett_block", mit(["ergebnis", "start"]));
    assert!(
        e.fehler && e.text.contains("schritte[1].teil") && e.text.contains("Reihenfolge"),
        "{}",
        e.text
    );
    assert_eq!(stand(d.path()), vorher);
    let e = rufe(&mut k, "brett_block", mit(["start", "ergebnis"]));
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
    assert_eq!(wb[0]["art"], "wb_block");
    assert_eq!(wb[0]["erklaerart"], "rechnen");
    assert_eq!(wb[0]["genauigkeit"], "normal");
    assert_eq!(
        wb[0]["quelle"],
        json!({"pdf": "Optik/Skript.pdf", "seite": 12})
    );
    assert_eq!(wb[0]["schritte"][1]["teil"], "ergebnis");
}

/// Test points 2, 3 and 26: a block lies in one call with its tiles; a formula KaTeX cannot set or
/// a sentence with LaTeX goes back to the tutor, and nothing of it is written.
#[test]
fn the_tutor_prepares_a_block_and_gets_a_broken_formula_back() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    optik_skript_anlegen(w.vault());
    let mut k = kasten(&w, FREI);
    let vorher = stand(d.path());
    for (eingabe, grund) in [
        (
            block("$\\frac{Q}{\\varepsilon_0$", "Wir starten bei Gauß."),
            "zeilen[1].rechts` („$\\frac{Q}{\\varepsilon_0$“) lässt sich nicht setzen: `{` ohne `}`",
        ),
        (
            block("$\\frac{Q}{\\varepsilon_0}$", "Also $E$."),
            "`schritte[0].satz` enthält „$“",
        ),
        (
            {
                let mut b = block("$\\frac{Q}{\\varepsilon_0}$", "Wir starten bei Gauß.");
                b["satz"] = "Also $E$.".into();
                b
            },
            "`brett_block` kennt `satz` nicht",
        ),
        (
            {
                // K3: a formula without its origin goes back with the field.
                let mut b = block("$\\frac{Q}{\\varepsilon_0}$", "Wir starten bei Gauß.");
                b["elemente"][0]["zeilen"][1]
                    .as_object_mut()
                    .unwrap()
                    .remove("herkunft");
                b
            },
            ".zeilen[1]`: Jede Formel sagt, woher sie kommt",
        ),
    ] {
        let e = rufe(&mut k, "brett_block", eingabe);
        assert!(e.fehler && e.text.contains(grund), "{}", e.text);
        assert_eq!(stand(d.path()), vorher, "nothing broken is written");
    }

    let e = rufe(
        &mut k,
        "brett_block",
        block("$\\frac{Q}{\\varepsilon_0}$", "Wir starten bei Gauß."),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let (brett, kachel) = (a["brett"].as_str().unwrap(), &a["elemente"][0]);
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(brett)).unwrap();
    assert_eq!(wb.len(), 1);
    assert_eq!(wb[0]["art"], "wb_block");
    assert_eq!(wb[0]["block"], a["block"]);
    assert_eq!(wb[0]["kacheln"], json!([kachel]));
    assert_eq!(
        wb[0]["schritte"][1]["zeiger"][0]["stelle"]["kachel"],
        *kachel
    );
    let st = lern_core::bretter::lesen(w.vault(), brett).unwrap();
    assert_eq!(st.elemente.len(), 1);
    // K3: the program suggests the mark (no subject: from the script by heart).
    let z = &st.elemente[0].element["zeilen"];
    assert_eq!(
        (&z[0]["marke"], &z[1]["marke"]),
        (&json!("auswendig"), &json!("hergeleitet"))
    );

    // The next block changes the tile it named by ID: one more line.
    let mut zeilen = st.elemente[0].element["zeilen"].clone();
    zeilen
        .as_array_mut()
        .unwrap()
        .push(json!({"links": "$E$", "rechts": "$\\frac{Q}{4\\pi\\varepsilon_0 r^2}$", "herkunft": "hergeleitet"}));
    let weiter = json!({"brett": brett, "aendere": [{"id": kachel, "felder": {"zeilen": zeilen}}],
        "block": {"schritte": [{"kachel": kachel, "zeile": 2, "satz": "Nach E aufgelöst."}]}});
    let e = rufe(&mut k, "brett_block", weiter);
    assert!(!e.fehler, "{}", e.text);
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(brett)).unwrap();
    assert_eq!(wb[1]["kacheln"], json!([kachel]));
}

/// Z1 (ergänzt): the example of the schema lies as it is; what the tutor got wrong most often
/// lies too, set right (topic outside, a formula with marks), and a new block without a kind goes
/// back with the example.
#[test]
fn the_example_lies_and_the_usual_slips_are_set_right() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    optik_skript_anlegen(w.vault());
    let mut k = kasten(&w, FREI);
    let vorher = stand(d.path());
    let mut ohne: Value = serde_json::from_str(lern_core::bretter::block::BEISPIEL).unwrap();
    ohne["block"].as_object_mut().unwrap().remove("art");
    let e = rufe(&mut k, "brett_block", ohne);
    assert!(
        e.fehler && e.text.contains("`block.art` fehlt"),
        "{}",
        e.text
    );
    assert_eq!(stand(d.path()), vorher);

    let beispiel: Value = serde_json::from_str(lern_core::bretter::block::BEISPIEL).unwrap();
    assert_eq!(beispiel["block"]["schritte"][0]["teil"], "start");
    assert_eq!(beispiel["weitere_schritte"][0]["teil"], "ergebnis");
    let e = rufe(&mut k, "brett_block", beispiel);
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
    let block = wb.iter().find(|e| e["art"] == "wb_block").unwrap();
    assert_eq!(block["schritte"][0]["teil"], "start");
    assert_eq!(block["schritte"][1]["teil"], "ergebnis");

    let lesen = json!({"brett": brett, "thema": "Ideales Gas",
        "elemente": [{"art": "formel", "herkunft": "hergeleitet", "formel": "$$\\htmlClass{t-p}{p}\\,V = n R T$$"}],
        "block": {"art": "formel_lesen", "schritte": [
            {"kachel": 1, "teil": "formel", "satz": "Das ist das ideale Gas."},
            {"kachel": 1, "teil": "teile", "satz": "p ist der Druck.",
             "zeiger": [{"art": "kreis", "stelle": {"kachel": 1, "marke": "t-p"}}]}]}});
    let e = rufe(&mut k, "brett_block", lesen);
    assert!(!e.fehler, "{}", e.text);
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
    let letzter = wb.last().unwrap();
    assert_eq!(letzter["thema"], "Ideales Gas");
    let st = lern_core::bretter::lesen(w.vault(), &brett).unwrap();
    let el = &st.elemente.last().unwrap().element;
    assert_eq!(el["art"], "zeile");
    assert_eq!(el["formel"], "$\\htmlClass{t-p}{p}\\,V = n R T$");
}

/// Test point 23: the tutor looks first, takes the template, adapts it and lays it in one block;
/// the log says which template.
#[test]
fn the_tutor_takes_a_template_and_the_log_names_it() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "kachel_vorlagen",
        json!({"suche": "sin mit Frequenz"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let funktion = a["vorlagen"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["key"] == "funktion")
        .unwrap();
    assert_eq!(a["gebaut"], json!([]));

    let mut el = funktion["element"].clone();
    el["funktionen"][0]["ausdruck"] = json!("sin(w * x)");
    el["regler"] = json!([{"name": "w", "von": 0.5, "bis": 5, "wert": 1}]);
    let block = |vorlage: &str| {
        json!({"lektion": LEKTION, "vorlage": vorlage, "elemente": [el.clone()],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Zieh am Regler für die Frequenz."}]}})
    };
    let e = rufe(&mut k, "brett_block", block("pendel"));
    assert!(
        e.fehler && e.text.contains("Keine Vorlage „pendel“"),
        "{}",
        e.text
    );

    let e = rufe(&mut k, "brett_block", block("funktion"));
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let brett = a["brett"].as_str().unwrap();
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(brett)).unwrap();
    let arten: Vec<&str> = wb.iter().map(|z| z["art"].as_str().unwrap()).collect();
    assert_eq!(arten, ["wb_block", "wb_vorlage"]);
    assert_eq!(wb[1]["vorlage"], "funktion");
    assert_eq!(wb[1]["kachel"], a["elemente"][0]);
}

/// Test point 24: nothing fits, so the tutor builds; the tile lies at once, a copy lies under
/// `Applets/` of the Cortex, and the next look finds it.
#[test]
fn the_tutor_builds_what_has_no_template_and_finds_it_again() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir(drive.path().join("Mechanik")).unwrap();
    let id = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    for s in [
        lern_core::dateien::Schalter::Cortex,
        lern_core::dateien::Schalter::Ablegen,
    ] {
        lern_core::dateien::schalter_setzen(w.vault(), id, "Mechanik", s, true).unwrap();
    }
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "kachel_vorlagen", json!({"suche": "Fadenpendel"}));
    assert_eq!(parse(&e.text)["gebaut"], json!([]));

    let bau = json!({"titel": "Fadenpendel", "cortex": "Mechanik", "lektion": LEKTION,
        "html": "<canvas id=\"c\"></canvas><script>let phi = 0.3;</script>",
        "b": 40, "h": 30, "satz": "Hier schwingt das Pendel."});
    let mut ohne_ort = bau.clone();
    ohne_ort.as_object_mut().unwrap().remove("h");
    let e = rufe(&mut k, "kachel_bauen", ohne_ort);
    assert!(e.fehler && e.text.contains("`h` fehlt"), "{}", e.text);
    // Feedback 4. 12. (#1332): a stamp-sized tile comes back with the way out and nothing is built.
    let mut klein = bau.clone();
    klein["b"] = 10.into();
    klein["h"] = 8.into();
    let e = rufe(&mut k, "kachel_bauen", klein);
    assert!(
        e.fehler && e.text.contains("mindestens 28 mal 20"),
        "{}",
        e.text
    );
    // A sentence that cannot be spoken is refused before the tafel is built (0.7, G1).
    let mut latex = bau.clone();
    latex["satz"] = "Hier schwingt $\\varphi$.".into();
    let e = rufe(&mut k, "kachel_bauen", latex);
    assert!(e.fehler && e.text.contains("ohne LaTeX"), "{}", e.text);
    assert!(lern_core::tafeln::liste(w.vault(), None)
        .unwrap()
        .is_empty());

    let e = rufe(&mut k, "kachel_bauen", bau);
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let (brett, ziel) = (a["brett"].as_str().unwrap(), a["ziel"].as_str().unwrap());
    let st = lern_core::bretter::lesen(w.vault(), brett).unwrap();
    assert_eq!(st.elemente[0].element["art"], "tafel");
    assert_eq!(st.elemente[0].element["ziel"], ziel);
    let pfad = a["abgelegt"].as_str().unwrap();
    assert!(
        pfad.starts_with(&format!("Mechanik/Applets/{ziel}-")),
        "{pfad}"
    );
    assert!(drive.path().join(pfad).join("tafel.md").is_file());

    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(brett)).unwrap();
    let arten: Vec<&str> = wb.iter().map(|z| z["art"].as_str().unwrap()).collect();
    assert_eq!(arten, ["wb_block", "wb_gebaut"]);
    assert_eq!(wb[0]["schritte"][0]["satz"], "Hier schwingt das Pendel.");
    assert_eq!(wb[1]["applet"], "Fadenpendel");
    assert_eq!(wb[1]["kachel"], a["elemente"][0]);
    assert_eq!(wb[1]["cortex"], "Mechanik");
    assert!(wb[1]["datei"].is_string());

    // The second time it is there at once.
    let e = rufe(&mut k, "kachel_vorlagen", json!({"suche": "ein Pendel"}));
    assert_eq!(parse(&e.text)["gebaut"][0]["ziel"], ziel);

    // Test report 0.6, finding 10: on a whiteboard the copy goes into its Cortex without his
    // naming it, and the log says where.
    let wb = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt()).unwrap();
    let e = rufe(
        &mut k,
        "kachel_bauen",
        json!({"titel": "Federpendel", "brett": wb.id,
            "html": "<canvas id=\"c\"></canvas><script>let k = 2;</script>",
            "x": 0, "y": 0, "b": 40, "h": 30}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let pfad = a["abgelegt"].as_str().unwrap();
    assert!(pfad.starts_with("Mechanik/Applets/"), "{pfad}");
    assert!(drive.path().join(pfad).join("tafel.md").is_file());
    let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&wb.id)).unwrap();
    let gebaut = log.iter().find(|z| z["art"] == "wb_gebaut").unwrap();
    assert_eq!(gebaut["cortex"], "Mechanik");
    assert!(gebaut["datei"].is_string());
    // Finding 15: every line of this whiteboard names its Cortex, the block too.
    assert!(log.iter().all(|z| z["cortex"] == "Mechanik"), "{log:?}");

    // Finding 9: a refused block says why, to the tutor and in the trail.
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": wb.id,
            "elemente": [{"art": "formel", "formel": "$\\frac{1}{2$", "x": 0, "y": 40}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Ein halb."}]}}),
    );
    assert!(e.fehler && e.text.contains("`{` ohne `}`"), "{}", e.text);
    let letzte = spur(w.vault())
        .into_iter()
        .rfind(|z| z["art"] == bruecke::TUTOR_ART)
        .unwrap();
    assert_eq!(
        (&letzte["werkzeug"], &letzte["ergebnis"]),
        (&json!("brett_block"), &json!("abgelehnt"))
    );
    let grund = letzte["grund"].as_str().unwrap();
    assert!(
        grund.contains("`{` ohne `}`") && !grund.contains('\n'),
        "{grund}"
    );
    assert!(grund.chars().count() <= bruecke::MAX_GRUND_ZEICHEN);
}

/// Test point 17 (K1): the first topic names the whiteboard, „nenn es Gauß“ renames it, also the
/// file under `Whiteboards/` of its Cortex.
#[test]
fn the_first_topic_names_a_whiteboard_and_the_tutor_renames_it() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir(drive.path().join("Mechanik")).unwrap();
    let id = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::schalter_setzen(
        w.vault(),
        id,
        "Mechanik",
        lern_core::dateien::Schalter::Cortex,
        true,
    )
    .unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let kopf = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    let mut k = kasten(&w, FREI);
    let block = |thema: &str| {
        json!({"brett": kopf.id, "elemente": [{"art": "text", "x": 0, "y": 0, "text": "F = m a"}],
            "block": {"art": "frei", "thema": thema, "schritte": [{"kachel": 1, "satz": format!("Das ist {thema}.")}]}})
    };
    for thema in ["Newton", "Impuls"] {
        let e = rufe(&mut k, "brett_block", block(thema));
        assert!(!e.fehler, "{}", e.text);
    }
    let titel = || {
        lern_core::bretter::lesen(w.vault(), &kopf.id)
            .unwrap()
            .titel
    };
    assert_eq!(titel(), "Newton");
    assert!(drive
        .path()
        .join("Mechanik/Whiteboards/Newton.whiteboard")
        .is_file());

    let e = rufe(
        &mut k,
        "whiteboard_umbenennen",
        json!({"brett": kopf.id, "titel": "Gauß"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["titel"], "Gauß");
    assert_eq!(titel(), "Gauß");
    assert!(drive
        .path()
        .join("Mechanik/Whiteboards/Gauß.whiteboard")
        .is_file());
    assert!(!drive
        .path()
        .join("Mechanik/Whiteboards/Newton.whiteboard")
        .exists());
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), Some(&kopf.id)).unwrap();
    let umbenannt: Vec<(&str, &str)> = wb
        .iter()
        .filter(|z| z["art"] == "wb_umbenannt")
        .map(|z| (z["titel"].as_str().unwrap(), z["wer"].as_str().unwrap()))
        .collect();
    assert_eq!(umbenannt, [("Newton", "tutor"), ("Gauß", "tutor")]);
    let e = rufe(
        &mut k,
        "whiteboard_umbenennen",
        json!({"brett": kopf.id, "titel": ""}),
    );
    assert!(e.fehler && e.text.contains("1 bis 200"), "{}", e.text);
}

/// Test finding 1 (0.6): he just starts writing, without „+“. The board the tutor makes is a
/// whiteboard, named after the topic and in the overview. Without a topic it has no Cortex, as
/// the tutor would have to guess it (test F12, Nachtest N2); with a topic of a Fach it lies in
/// the Cortex of that Fach (16. 11.).
#[test]
fn a_block_without_a_board_makes_a_whiteboard() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = mechanik(&w, false);
    let mut k = kasten(&w, FREI);
    let block = json!({"elemente": [{"art": "text", "x": 0, "y": 0, "text": "F = m a"}],
        "block": {"art": "frei", "thema": "Newton", "schritte": [{"kachel": 1, "satz": "Das ist Newton."}]}});
    let e = rufe(&mut k, "brett_block", block.clone());
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();
    // The answer and the stage name it as the topic did (test finding 14).
    assert_eq!(parse(&e.text)["titel"], "Newton");
    let liste = lern_core::bretter::whiteboards::liste(w.vault()).unwrap();
    assert_eq!(liste.len(), 1);
    assert_eq!(
        (
            liste[0].id.as_str(),
            liste[0].titel.as_str(),
            liste[0].cortex.as_str()
        ),
        (brett.as_str(), "Newton", "")
    );
    assert!(!drive
        .path()
        .join("Mechanik/Whiteboards/Newton.whiteboard")
        .exists());
    // Without the app (another client) the next block without `brett` goes on there; it says
    // something new, the same again is refused (Z1d, E10).
    let mut weiter = block.clone();
    weiter["block"]["schritte"][0]["satz"] = json!("Das ist Newtons zweites Gesetz.");
    let e = rufe(&mut k, "brett_block", block.clone());
    assert!(e.fehler && e.text.contains("schon"), "{}", e.text);
    let e = rufe(&mut k, "brett_block", weiter);
    assert_eq!(parse(&e.text)["brett"], brett, "{}", e.text);
    assert_eq!(
        lern_core::bretter::whiteboards::liste(w.vault())
            .unwrap()
            .len(),
        1
    );

    // The app shows no whiteboard (Nachtest N1, test F1): a new one, not today's first.
    let jetzt = chrono::Local::now().fixed_offset();
    let z = buehne::Zustand {
        ansicht: "tutor".into(),
        ..Default::default()
    };
    buehne::zustand_schreiben(w.vault(), &z, jetzt).unwrap();
    let e = rufe(&mut k, "brett_block", block);
    let zweites = parse(&e.text)["brett"].as_str().unwrap().to_string();
    assert_ne!(zweites, brett, "{}", e.text);

    // With a topic (Nachtest N2): a whiteboard of that topic, in the Cortex of its Fach, with its
    // file, in the overview, its events with the Cortex (test points 11, 17, 34).
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"thema": THEMA, "elemente": [{"art": "text", "x": 0, "y": 0, "text": "a"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Erst a."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let drittes = parse(&e.text)["brett"].as_str().unwrap().to_string();
    let kopf = lern_core::bretter::fuer_tutor(w.vault(), &drittes).unwrap();
    assert_eq!(kopf.thema.as_deref(), Some(THEMA));
    assert_eq!(kopf.cortex.as_deref(), Some(FACH_CORTEX));
    assert!(drive
        .path()
        .join(FACH_CORTEX)
        .join("Whiteboards")
        .join(format!("{}.whiteboard", kopf.titel))
        .is_file());
    let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&drittes)).unwrap();
    assert!(log.iter().all(|z| z["cortex"] == FACH_CORTEX), "{log:?}");
    let ids: Vec<String> = lern_core::bretter::whiteboards::liste(w.vault())
        .unwrap()
        .into_iter()
        .map(|w| w.id)
        .collect();
    assert_eq!(ids.len(), 3);
    assert!(ids.contains(&drittes) && ids.contains(&zweites));
}

/// The Cortex of the example's Fach „Testfach Mechanik“, with a sorting number in front.
const FACH_CORTEX: &str = "01-Testfach Mechanik";

/// A Datei-Vault with the Cortexe „Mechanik“ and [`FACH_CORTEX`]; `ablegen` also lets the tutor
/// file built things there.
fn mechanik(w: &Werkzeuge, ablegen: bool) -> tempfile::TempDir {
    use lern_core::dateien::{self, Schalter};
    let drive = tempfile::tempdir().unwrap();
    for c in ["Mechanik", FACH_CORTEX] {
        std::fs::create_dir(drive.path().join(c)).unwrap();
    }
    let id = dateien::einrichten(w.vault(), drive.path()).unwrap().id;
    for c in ["Mechanik", FACH_CORTEX] {
        dateien::schalter_setzen(w.vault(), id, c, Schalter::Cortex, true).unwrap();
        if ablegen {
            dateien::schalter_setzen(w.vault(), id, c, Schalter::Ablegen, true).unwrap();
        }
    }
    drive
}

/// Audit 0.6, finding 6: without `brett` the tutor writes on the whiteboard open in the app, not
/// on the first of the day.
#[test]
fn without_brett_the_tutor_writes_on_the_open_whiteboard() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let _drive = mechanik(&w, false);
    let jetzt = chrono::Local::now().fixed_offset();
    let erstes = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    let offen = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    assert!(erstes.id < offen.id);
    let z = buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(buehne::Befehl::Brett {
            brett: offen.id.clone(),
            titel: offen.titel.clone(),
        }),
        ..Default::default()
    };
    buehne::zustand_schreiben(w.vault(), &z, jetzt).unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"elemente": [{"art": "text", "x": 0, "y": 0, "text": "F = m a"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Das ist Newton."}]}}),
    );
    assert_eq!(parse(&e.text)["brett"], offen.id, "{}", e.text);
    let e = rufe(&mut k, "brett_lesen", json!({}));
    assert_eq!(parse(&e.text)["elemente"].as_array().unwrap().len(), 1);
}

/// Z1b, test points 14, 19, 21: the kind follows from the request, the core holds the first new
/// block of the turn to it (API took „Was ist das“ for „Was sagt mir die Formel“). After it the
/// tutor goes on as the parts need.
#[test]
fn the_first_block_takes_the_kind_the_request_names() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k =
        kasten(&w, FREI).mit_auftrag("Was ist der Unterschied zwischen Bosonen und Fermionen?");
    let block = |art: &str, teile: &[&str]| {
        let elemente: Vec<Value> = teile
            .iter()
            .map(|t| json!({"art": "text", "text": t}))
            .collect();
        let schritte: Vec<Value> = teile
            .iter()
            .enumerate()
            .map(|(i, t)| json!({"kachel": i + 1, "teil": t, "satz": "So ist es."}))
            .collect();
        json!({"elemente": elemente, "block": {"art": art, "schritte": schritte}})
    };
    let frei = json!({"elemente": [{"art": "text", "text": "Spin"}],
        "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "So ist es."}]}});
    let e = rufe(&mut k, "brett_block", frei.clone());
    assert!(e.fehler, "{}", e.text);
    assert!(
        e.text.contains("`vergleich` (Vergleich)") && e.text.contains("kopf, zeile, kern"),
        "{}",
        e.text
    );
    let e = rufe(&mut k, "brett_block", block("was_ist_das", &["skizze"]));
    assert!(e.fehler && e.text.contains("`vergleich`"), "{}", e.text);
    let e = rufe(
        &mut k,
        "brett_block",
        block("vergleich", &["kopf", "zeile", "kern"]),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(&mut k, "brett_block", frei.clone());
    assert!(!e.fehler, "{}", e.text);
    // A request that names no kind leaves it to the tutor.
    let mut k = kasten(&w, FREI).mit_auftrag("Danke, passt.");
    let mut frei = frei;
    frei["block"]["schritte"][0]["satz"] = json!("Spin ist halbzahlig.");
    assert!(!rufe(&mut k, "brett_block", frei).fehler);
}

/// Z1d, test point 25 (API): „kurz“ came as `normal`; the first new block takes how exact the
/// request asks for.
#[test]
fn the_first_block_takes_how_exact_the_request_asks_for() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI)
        .mit_auftrag("Erklär mir kurz die Formel E = Q/(4πε₀r²) für das Feld einer Punktladung.");
    let block = |genau: &str| {
        json!({"elemente": [{"art": "formel", "herkunft": "hergeleitet", "formel": "$E = \\frac{Q}{4\\pi\\varepsilon_0 r^2}$"}],
            "block": {"art": "formel_lesen", "genauigkeit": genau,
                "schritte": [{"kachel": 1, "teil": "formel", "satz": "Das ist das Feld."}]}})
    };
    let e = rufe(&mut k, "brett_block", block("normal"));
    assert!(e.fehler && e.text.contains("„kurz“"), "{}", e.text);
    let e = rufe(&mut k, "brett_block", block("kurz"));
    assert!(!e.fehler, "{}", e.text);
}

/// Z1b, test point 26: a new topic goes on a new whiteboard, never on another one that is there.
/// API passed the `thema` of a board of the test vault made the same day, wrote on it and named it
/// after the new topic; Abo stayed on the open one.
#[test]
fn a_new_topic_goes_on_a_new_whiteboard_never_on_another_one() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let _drive = mechanik(&w, false);
    let jetzt = chrono::Local::now().fixed_offset();
    let mut k = kasten(&w, FREI);
    let n = std::cell::Cell::new(0);
    let block = |extra: Value| {
        n.set(n.get() + 1);
        let satz = format!("Das ist Newton, zum {}.", n.get());
        let mut b = json!({"elemente": [{"art": "text", "text": "F = m a"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": satz}]}});
        b.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        b
    };
    // A board of the topic from today, as the test vault has them, with one block.
    let e = rufe(&mut k, "brett_block", block(json!({"thema": THEMA})));
    let fremd = parse(&e.text)["brett"].as_str().unwrap().to_string();
    let fremd_titel = lern_core::bretter::fuer_tutor(w.vault(), &fremd)
        .unwrap()
        .titel;
    let offen = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    // What the app reports when it shows a whiteboard.
    let zeigt = |brett: &str| {
        let z = buehne::Zustand {
            ansicht: "tutor".into(),
            buehne: Some(buehne::Befehl::Brett {
                brett: brett.into(),
                titel: "x".into(),
            }),
            ..Default::default()
        };
        buehne::zustand_schreiben(w.vault(), &z, jetzt).unwrap();
    };
    zeigt(&offen.id);
    // An empty open one would take the block (Z1d, E2); this one has had a step.
    let e = rufe(&mut k, "brett_block", block(json!({})));
    assert_eq!(parse(&e.text)["brett"], offen.id.as_str(), "{}", e.text);

    // With the app, a topic is a new whiteboard, not today's one of that topic.
    let e = rufe(&mut k, "brett_block", block(json!({"thema": THEMA})));
    assert!(!e.fehler, "{}", e.text);
    let neu = parse(&e.text)["brett"].as_str().unwrap().to_string();
    assert!(neu != fremd && neu != offen.id, "{}", e.text);
    // Once the app shows it, the next block of that topic goes on it.
    zeigt(&neu);
    let e = rufe(&mut k, "brett_block", block(json!({"thema": THEMA})));
    assert_eq!(parse(&e.text)["brett"], neu.as_str(), "{}", e.text);
    zeigt(&offen.id);
    // „Neues Thema“ without a topic of the vault: a new one too.
    let e = rufe(
        &mut k,
        "brett_block",
        block(json!({"neues_whiteboard": true})),
    );
    assert!(!e.fehler, "{}", e.text);
    let frei = parse(&e.text)["brett"].as_str().unwrap().to_string();
    assert!(![&fremd, &offen.id, &neu].contains(&&frei), "{}", e.text);
    // Made in this answer, it may be named before the app reports it (review #566, Kann 5); in
    // the next answer only the open one.
    let e = rufe(&mut k, "brett_block", block(json!({"brett": frei})));
    assert_eq!(parse(&e.text)["brett"], frei.as_str(), "{}", e.text);
    // In the next answer another board by its ID is neither written on nor renamed while the app
    // shows this one; the block goes on the open one (0.8, S5: 9 of 58 refusals).
    k = kasten(&w, FREI);
    for anderes in [&frei, &fremd] {
        let e = rufe(&mut k, "brett_block", block(json!({"brett": anderes})));
        assert_eq!(parse(&e.text)["brett"], offen.id.as_str(), "{}", e.text);
    }
    let e = rufe(
        &mut k,
        "whiteboard_umbenennen",
        json!({"brett": fremd, "titel": "Brewster-Winkel"}),
    );
    assert!(e.fehler, "{}", e.text);
    let kopf = lern_core::bretter::fuer_tutor(w.vault(), &fremd).unwrap();
    assert_eq!(kopf.titel, fremd_titel);
    let liegt = lern_core::bretter::lesen(w.vault(), &fremd).unwrap();
    assert_eq!(liegt.elemente.len(), 1);
    // The open one by its ID goes, reading another one too.
    let e = rufe(&mut k, "brett_block", block(json!({"brett": offen.id})));
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(&mut k, "brett_lesen", json!({"brett": fremd}));
    assert!(!e.fehler, "{}", e.text);
}

/// Z1d, E2: after „+“ the first block of a new topic goes on the empty whiteboard the app shows,
/// not on another new one without a Cortex. A new one beside a full one does not take its Cortex:
/// only where it is clear (16. 11., test F12).
#[test]
fn a_new_topic_takes_the_open_empty_whiteboard_and_a_new_one_guesses_no_cortex() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let _drive = mechanik(&w, false);
    let jetzt = chrono::Local::now().fixed_offset();
    let plus = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    let z = buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(buehne::Befehl::Brett {
            brett: plus.id.clone(),
            titel: plus.titel.clone(),
        }),
        ..Default::default()
    };
    buehne::zustand_schreiben(w.vault(), &z, jetzt).unwrap();
    let mut k = kasten(&w, FREI);
    let block = json!({"neues_whiteboard": true, "elemente": [{"art": "text", "text": "F = m a"}],
        "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Das ist Newton."}]}});
    let e = rufe(&mut k, "brett_block", block.clone());
    assert_eq!(parse(&e.text)["brett"], plus.id.as_str(), "{}", e.text);
    assert_eq!(parse(&e.text)["neu"], false, "{}", e.text);
    let gelegt = parse(&e.text)["elemente"].clone();
    // Now it is full: the next new topic gets a new whiteboard, without a Cortex.
    let e = rufe(&mut k, "brett_block", block.clone());
    let neu = parse(&e.text)["brett"].as_str().unwrap().to_string();
    assert_ne!(neu, plus.id, "{}", e.text);
    let kopf = lern_core::bretter::fuer_tutor(w.vault(), &neu).unwrap();
    assert_eq!(kopf.cortex, None, "{kopf:?}");
    // Prüfer, fourth round: cleared with `weg` it is empty, but not just made with „+“.
    let e = rufe(
        &mut k,
        "brett_lege",
        json!({"brett": plus.id, "weg": gelegt}),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(&mut k, "brett_block", block.clone());
    assert_ne!(parse(&e.text)["brett"], plus.id.as_str(), "{}", e.text);
    // An empty board of a lesson is no whiteboard: a new topic does not go there.
    let stunde =
        lern_core::bretter::anlegen(w.vault(), "Pendel", None, None, Some(LEKTION)).unwrap();
    let z = buehne::Zustand {
        buehne: Some(buehne::Befehl::Brett {
            brett: stunde.id.clone(),
            titel: stunde.titel.clone(),
        }),
        ..z
    };
    buehne::zustand_schreiben(w.vault(), &z, jetzt).unwrap();
    let e = rufe(&mut k, "brett_block", block);
    assert!(!e.fehler, "{}", e.text);
    assert_ne!(parse(&e.text)["brett"], stunde.id.as_str(), "{}", e.text);
}

/// Audit 0.6, finding 18 and test point 24: built as the first thing of a new chat, without a
/// board, on a topic of a Fach the copy lands in `Applets/` of the Cortex the new whiteboard went
/// to. Without a topic there is none to guess from (test F12).
#[test]
fn a_thing_built_first_lands_in_the_cortex_of_the_new_whiteboard() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = mechanik(&w, true);
    let mut k = kasten(&w, FREI);
    let mut bau = json!({"titel": "Fadenpendel", "html": "<canvas id=\"c\"></canvas><script>let phi = 0.3;</script>",
        "x": 0, "y": 0, "b": 40, "h": 30});
    let e = rufe(&mut k, "kachel_bauen", bau.clone());
    assert!(!e.fehler, "{}", e.text);
    assert!(parse(&e.text)["nicht_abgelegt"].is_string(), "{}", e.text);
    bau["thema"] = json!(THEMA);
    let e = rufe(&mut k, "kachel_bauen", bau);
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let pfad = a["abgelegt"].as_str().unwrap_or_else(|| panic!("{a}"));
    assert!(
        pfad.starts_with(&format!("{FACH_CORTEX}/Applets/")),
        "{pfad}"
    );
    assert!(drive.path().join(pfad).join("tafel.md").is_file());
    let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(a["brett"].as_str().unwrap()))
        .unwrap();
    let gebaut = log.iter().rfind(|z| z["art"] == "wb_gebaut").unwrap();
    assert_eq!(gebaut["cortex"], FACH_CORTEX);
}

/// Audit 0.6, finding 21: a block may change the text of a connection beside its tiles.
#[test]
fn a_block_changes_a_connection() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"lektion": LEKTION,
            "elemente": [{"art": "text", "x": 0, "y": 0, "text": "a"}, {"art": "text", "x": 0, "y": 10, "text": "b"}],
            "verbinde": [{"von": 1, "nach": 2, "text": "daraus"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Erst a."}, {"kachel": 2, "satz": "Dann b."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let (brett, kachel, verbindung) = (&a["brett"], &a["elemente"][0], &a["verbindungen"][0]);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "aendere": [{"id": verbindung, "felder": {"text": "also"}}],
            "block": {"schritte": [{"kachel": kachel, "satz": "Daraus folgt b."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let st = lern_core::bretter::lesen(w.vault(), brett.as_str().unwrap()).unwrap();
    assert_eq!(st.verbindungen[0].text.as_deref(), Some("also"));
    let wb = lern_core::bretter::protokoll::lesen(w.vault(), brett.as_str()).unwrap();
    assert_eq!(wb[1]["kacheln"], json!([]));
}

/// 0.7, Z1-K3: an arrow without `nach` reaches the tutor as a refusal, not as a silent circle.
#[test]
fn a_block_refuses_an_arrow_without_an_end() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"lektion": LEKTION,
            "elemente": [{"art": "text", "x": 0, "y": 0, "text": "a"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Hier a.",
                "zeiger": [{"art": "pfeil", "stelle": {"kachel": 1}}]}]}}),
    );
    assert!(e.fehler, "{}", e.text);
    assert!(e.text.contains("Ein `pfeil` braucht `nach`."), "{}", e.text);
}

/// 0.8, S5 (Mitspielen): the first step of a call still being written is checked and placed on
/// the open board like the real call, and nothing is written.
#[test]
fn a_preview_places_the_first_step_on_the_open_board_and_writes_nothing() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let _drive = mechanik(&w, false);
    let jetzt = chrono::Local::now().fixed_offset();
    let offen = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    let z = buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(buehne::Befehl::Brett {
            brett: offen.id.clone(),
            titel: "x".into(),
        }),
        ..Default::default()
    };
    buehne::zustand_schreiben(w.vault(), &z, jetzt).unwrap();
    let vorher = stand(d.path());
    let teil = r#"{"block": {"art": "rechnen", "schritte": [{"kachel": 1, "teil": "start", "satz": "Erst a."}, {"kachel": 2"#;
    let ganz = format!("{teil}, \"satz\": \"Dann b.\"}}]}}, \"elemente\": [{{\"art\": \"text\", \"text\": \"a\"}}, {{\"art\": \"text\", \"text\": \"b\"}}]}}");
    assert!(serde_json::from_str::<Value>(&ganz).is_ok(), "{ganz}");
    let bis = ganz.find(r#", {"art": "text", "text": "b""#).unwrap();
    let vorab = lern_core::bretter::vorab::vorab(&ganz[..bis]).unwrap();
    let (st, b) = w.brett_vorschau(&vorab).unwrap();
    assert_eq!(st.id, offen.id);
    assert_eq!(b.schritte.len(), 1);
    assert_eq!(b.kacheln.len(), 1);
    assert!(st
        .elemente
        .iter()
        .any(|l| l.element["id"] == b.kacheln[0].as_str()));
    assert_eq!(stand(d.path()), vorher, "nothing written");
    // What the real call would refuse shows nothing ahead either.
    let falsch = json!({"elemente": [{"art": "text", "text": "a"}],
        "block": {"art": "frei", "schritte": [{"kachel": 2, "satz": "Erst a."}]}});
    assert!(w.brett_vorschau(&falsch).is_err());
}

/// 0.8, N3: a block that would make a new whiteboard plays ahead too, on a board without ID,
/// and nothing is made or written.
#[test]
fn a_preview_of_a_block_for_a_new_whiteboard_comes_on_a_board_without_id() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let _drive = mechanik(&w, false);
    // The open board has a block: a new topic gets a new whiteboard (an empty one would be taken).
    let jetzt = chrono::Local::now().fixed_offset();
    let offen = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    let z = buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(buehne::Befehl::Brett {
            brett: offen.id.clone(),
            titel: "x".into(),
        }),
        ..Default::default()
    };
    buehne::zustand_schreiben(w.vault(), &z, jetzt).unwrap();
    w.brett_block(
        &json!({"elemente": [{"art": "text", "text": "alt"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Alt."}]}}),
        &Wunsch::default(),
    )
    .unwrap();
    let vorher = stand(d.path());
    let teil = r#"{"neues_whiteboard": true, "block": {"thema": "Dipol", "art": "rechnen", "schritte": [{"kachel": 1, "teil": "start", "satz": "Erst a."}]}, "elemente": [{"art": "text", "text": "a"}"#;
    let vorab = lern_core::bretter::vorab::vorab(teil).unwrap();
    let (st, b) = w.brett_vorschau(&vorab).unwrap();
    assert_eq!(st.id, "");
    assert_eq!(b.schritte.len(), 1);
    assert_eq!(st.elemente.len(), 1);
    assert_eq!(st.elemente[0].element["id"], b.kacheln[0].as_str());
    assert_eq!(stand(d.path()), vorher, "no board made, nothing written");
}

/// 0.8, S5: the block's own fields written outside it are put into it, not refused.
#[test]
fn fields_of_the_block_written_outside_it_are_taken() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"lektion": LEKTION, "art": "frei", "genauigkeit": "kurz",
            "elemente": [{"art": "text", "text": "a b c d e f g h i j k l m n o p"}],
            "block": {"schritte": [{"kachel": 1, "satz": "Hier a."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    // D2 (0.8.55): a block gets the hints too, and is written.
    let a = parse(&e.text);
    assert!(
        a["didaktik"][0].as_str().unwrap().contains("16 Wörter"),
        "{a}"
    );
    // Anything else outside is still named.
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"lektion": LEKTION, "teil": "start"}),
    );
    assert!(
        e.fehler && e.text.contains("kennt `teil` nicht"),
        "{}",
        e.text
    );
}

/// Audit 0.6, finding 22: `schritt` and `satz` of `brett_lege` have no place in a block, also when
/// `brett_block` is called without the tutor's check of the fields.
#[test]
fn a_block_refuses_the_step_and_sentence_of_brett_lege() {
    let (_d, w) = beispiel();
    let wunsch = Wunsch {
        trocken: true,
        ..Wunsch::default()
    };
    for k in ["schritt", "satz"] {
        let mut e = json!({"elemente": [{"art": "text", "x": 0, "y": 0, "text": "a"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Erst a."}]}});
        e[k] = json!(1);
        let f = w.brett_block(&e, &wunsch).unwrap_err();
        assert!(f.contains(&format!("kennt `{k}` nicht")), "{f}");
    }
}

/// 0.6, K5 (test points 9 and 33): a question in between lies in the history, not on the board;
/// „mach das anders“ and „merk dir das“ leave their lines, and the rule reaches the next turn.
#[test]
fn a_question_goes_to_the_chat_bar_and_a_yes_is_remembered_until_taken_back() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir(drive.path().join("Mechanik")).unwrap();
    let id = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::schalter_setzen(
        w.vault(),
        id,
        "Mechanik",
        lern_core::dateien::Schalter::Cortex,
        true,
    )
    .unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let kopf = lern_core::bretter::whiteboards::anlegen(w.vault(), "Mechanik", jetzt).unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": kopf.id, "elemente": [{"art": "text", "x": 0, "y": 0, "text": "E(r)"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Das Feld."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let kachel = parse(&e.text)["elemente"][0].clone();
    let liegt = || {
        lern_core::bretter::lesen(w.vault(), &kopf.id)
            .unwrap()
            .elemente
            .len()
    };
    let verlauf = |art: &str| -> Vec<Value> {
        lern_core::bretter::protokoll::lesen(w.vault(), Some(&kopf.id))
            .unwrap()
            .into_iter()
            .filter(|z| z["art"] == art)
            .map(|z| Value::Object(z.into_iter().collect()))
            .collect()
    };

    // The question: one line in the history with the right answer as a list, nothing on the board.
    let frage = |optionen: Value| json!({"brett": kopf.id, "text": "Wie fällt $E$ ab?", "optionen": optionen, "richtig": 1, "kachel": kachel});
    let e = rufe(
        &mut k,
        "frage_stellen",
        frage(json!([{"text": "mit $1/r$"}])),
    );
    assert!(e.fehler && verlauf("wb_frage").is_empty(), "{}", e.text);
    let e = rufe(
        &mut k,
        "frage_stellen",
        frage(json!([{"text": "mit $1/r$"}, {"text": "mit $1/r^2$", "erklaerung": "Kugelfläche"}])),
    );
    assert!(!e.fehler, "{}", e.text);
    let gestellt = verlauf("wb_frage");
    assert_eq!(gestellt.len(), 1);
    assert_eq!(gestellt[0]["frage"], parse(&e.text)["frage"]);
    let richtig_idx = gestellt[0]["richtig"][0].as_u64().unwrap() as usize;
    assert_eq!(gestellt[0]["optionen"][richtig_idx]["text"], "mit $1/r^2$");
    assert_eq!(gestellt[0]["kachel"], kachel);
    assert_eq!(gestellt[0]["cortex"], "Mechanik");
    assert_eq!(liegt(), 1);
    // The app can answer it, and the core says whether it was right.
    let mut antwort = lern_core::log::Event::new();
    antwort.insert("art".into(), "wb_frage_beantwortet".into());
    antwort.insert("brett".into(), kopf.id.clone().into());
    antwort.insert("frage".into(), gestellt[0]["frage"].clone());
    antwort.insert("gewaehlt".into(), richtig_idx.into());
    lern_core::bretter::protokoll::schreibe(w.vault(), antwort, jetzt).unwrap();
    assert_eq!(verlauf("wb_frage_beantwortet")[0]["richtig"], true);

    // „Mach das anders“: the tile changes, his words stand in the history with that tile.
    let anders = |feedback: &str| {
        json!({"brett": kopf.id, "feedback": feedback,
            "aendere": [{"id": kachel, "felder": {"groesse": "gross"}}],
            "block": {"schritte": [{"kachel": kachel, "satz": "Jetzt größer."}]}})
    };
    let e = rufe(&mut k, "brett_block", anders(" "));
    assert!(e.fehler && e.text.contains("`feedback`"), "{}", e.text);
    assert_eq!(verlauf("wb_block").len(), 1);
    let e = rufe(&mut k, "brett_block", anders("mach die Schrift größer"));
    assert!(!e.fehler, "{}", e.text);
    let feedback = verlauf("wb_feedback");
    assert_eq!(feedback.len(), 1);
    assert_eq!(feedback[0]["text"], "mach die Schrift größer");
    assert_eq!(feedback[0]["kachel"], kachel);
    assert_eq!(feedback[0]["cortex"], "Mechanik");

    // „Ja“: the rule is in the guide of the next turn, on every whiteboard.
    let regel = "Schrift auf dem Whiteboard groß setzen.";
    let merk = |regel: &str, brett: &str| json!({"regel": regel, "grund": "Nutzer: mach die Schrift größer", "brett": brett});
    let e = rufe(
        &mut k,
        "anleitung_aendern",
        merk(regel, "01M7D4J9Z3F5P7B1S6E0Y4G8KC"),
    );
    assert!(e.fehler && e.text.contains("Kein Brett"), "{}", e.text);
    // Against the core of the method: refused, and nothing is remembered or logged.
    let e = rufe(
        &mut k,
        "anleitung_aendern",
        merk("Die Lösung sofort zeigen.", &kopf.id),
    );
    assert!(e.fehler, "{}", e.text);
    assert!(skills::gemerkt(w.vault()).is_empty() && verlauf("wb_feedback_gemerkt").is_empty());
    let e = rufe(&mut k, "anleitung_aendern", merk(regel, &kopf.id));
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(skills::gemerkt(w.vault()), [regel]);
    let gemerkt = verlauf("wb_feedback_gemerkt");
    assert_eq!(gemerkt.len(), 1);
    assert_eq!(gemerkt[0]["text"], regel);
    assert_eq!(gemerkt[0]["cortex"], "Mechanik");
    let system = skills::system_text_mit(&skills::waehle(FREI), "", &skills::gemerkt(w.vault()));
    assert!(system.contains(&format!("\n- {regel}")));
    // The tutor outside the app reads the same rule.
    assert_eq!(
        parse(&w.tutor_anleitung(None).unwrap())["erfahrungen"][0]["regel"],
        regel
    );

    // „Nimm das zurück“: gone from the guide, and the history says which rule.
    let e = rufe(&mut k, "anleitung_zurueck", json!({"brett": kopf.id}));
    assert!(!e.fehler, "{}", e.text);
    assert!(skills::gemerkt(w.vault()).is_empty());
    let zurueck = verlauf("wb_feedback_zurueck");
    assert_eq!(zurueck.len(), 1);
    assert_eq!(zurueck[0]["text"], regel);
    // Without a whiteboard the rule is kept all the same, with no line in a history.
    let e = rufe(
        &mut k,
        "anleitung_aendern",
        json!({"regel": regel, "grund": "Nutzer: merk dir das"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(skills::gemerkt(w.vault()), [regel]);
    assert_eq!(verlauf("wb_feedback_gemerkt").len(), 1);
}

#[test]
fn a_board_of_a_lesson_kept_back_stays_closed() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let id = parse(&rufe(&mut k, "brett_lege", schritt(LEKTION)).text)["brett"]
        .as_str()
        .unwrap()
        .to_string();
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise.md"),
        &format!("---\nid: {VERDECKT}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: ['{LEKTION}']\n---\nGeheim.\n"),
    );
    let mut k = kasten(&w, FREI);
    for (name, eingabe) in [
        ("brett_lesen", json!({ "brett": id })),
        ("brett_lesen", json!({ "lektion": LEKTION })),
        ("brett_lege", schritt(LEKTION)),
        ("brett_lege", json!({"brett": id, "weg": [id]})),
    ] {
        let e = rufe(&mut k, name, eingabe);
        assert!(
            e.fehler && e.text.contains("zurückgehalten"),
            "{name}: {}",
            e.text
        );
    }
}

/// Practice as tools (KERN-3): the rules are the core's, the tutor only carries the attempt in.
#[test]
fn the_tutor_practises_through_the_rules_of_the_core_without_a_click() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    // The switch of the bridge is no matter here: the session belongs to the hour.
    bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let mut k = kasten(&w, FREI);
    let vorher = stand(d.path());
    let probe = rufe(
        &mut k,
        "aufgabe_stellen",
        json!({"lektion": LEKTION, "schritt": "s-ansatz", "trocken": true}),
    );
    assert!(!probe.fehler, "{}", probe.text);
    assert_eq!(stand(d.path()), vorher, "a dry run writes nothing");

    let e = rufe(
        &mut k,
        "aufgabe_stellen",
        json!({"lektion": LEKTION, "schritt": "s-ansatz"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert!(
        !e.text.contains("Zweimal ableiten"),
        "no solution: {}",
        e.text
    );
    let a = parse(&e.text);
    let aufgabe = a["aufgabe"]["id"].as_str().unwrap().to_string();

    // The misuses, each refused by the core.
    for (name, eingabe, wort) in [
        ("loesung_zeigen", json!({"aufgabe": aufgabe}), "Versuch"),
        (
            "hinweis_geben",
            json!({"aufgabe": aufgabe, "stufe": 2, "weiss_nicht": true}),
            "Stufe 1",
        ),
        (
            "hinweis_geben",
            json!({"aufgabe": "01M61H2CRWABBTQCJQ6750P1XX", "weiss_nicht": true}),
            "gibt es nicht",
        ),
        ("schritt_vorrechnen", json!({"aufgabe": aufgabe}), "Versuch"),
    ] {
        let e = rufe(&mut k, name, eingabe);
        assert!(e.fehler && e.text.contains(wort), "{name}: {}", e.text);
    }
    let e = rufe(
        &mut k,
        "hinweis_geben",
        json!({"aufgabe": aufgabe, "stufe": 1, "versuch": "omega = D/m"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let h = parse(&e.text);
    assert!(h["text"].as_str().unwrap().contains("zweimal"));
    assert_eq!(h["hilfe"], 1);
    let e = rufe(&mut k, "loesung_zeigen", json!({"aufgabe": aufgabe}));
    assert!(
        !e.fehler && e.text.contains("Zweimal ableiten"),
        "{}",
        e.text
    );
    let e = rufe(
        &mut k,
        "beleg_melden",
        json!({"aufgabe": aufgabe, "knoten": [crate::testhilfe::KNOTEN], "ergebnis": "richtig"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert!(k.vorhaben().is_empty(), "no card waits for a click");

    let z = lern_core::log::read_all(&w.vault().path("sitzungen"))
        .unwrap()
        .events;
    let beleg = z.iter().find(|e| e["art"] == "tutor_beleg").unwrap();
    assert_eq!(beleg["hilfe"], "vorgerechnet", "after the solution");
    let wie: Vec<String> = spur(w.vault())
        .iter()
        .filter(|e| e["art"] == bruecke::TUTOR_ART)
        .map(|e| {
            format!(
                "{} {}",
                e["werkzeug"].as_str().unwrap(),
                e["ergebnis"].as_str().unwrap()
            )
        })
        .collect();
    assert_eq!(
        wie,
        [
            "aufgabe_stellen geprueft",
            "aufgabe_stellen geschrieben",
            "loesung_zeigen abgelehnt",
            "hinweis_geben abgelehnt",
            "hinweis_geben abgelehnt",
            "schritt_vorrechnen abgelehnt",
            "hinweis_geben geschrieben",
            "loesung_zeigen geschrieben",
            "beleg_melden geschrieben",
        ]
    );
}

/// VERTRAG-1: what the sheet asks of `suche` reaches the tutor of the app: a PDF hit with the
/// `quelle` and `seite` that `zeige_pdf` and an `ausschnitt` take, without its snippet.
#[test]
fn a_pdf_hit_reaches_the_tutor_with_quelle_and_seite() {
    let (_d, w) = beispiel();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("blatt3.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let seite = |seite, text: &str| lern_core::quelltext::SeitenText {
        seite,
        text: text.into(),
    };
    lern_core::pdftext::ablegen(
        w.vault(),
        "blatt3.pdf",
        &[
            seite(1, "Deckblatt"),
            seite(2, "Aufgabe 2: Zonenplatte bündelt Licht"),
        ],
    )
    .unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    let hit = &t["treffer"][0];
    assert_eq!(hit["typ"], "pdf", "{t}");
    assert_eq!(
        (hit["quelle"].as_str(), hit["seite"].as_u64()),
        (Some("blatt3.pdf"), Some(2))
    );
    assert!(hit.get("ausschnitt").is_none(), "{t}");
    let zeige = json!({"quelle": hit["quelle"], "seite": hit["seite"]});
    assert!(!rufe(&mut k, "zeige_pdf", zeige).fehler);
}

/// VERTRAG-1: `satz` needs its `schritt`, and the refusal says which number.
#[test]
fn a_sentence_without_a_step_names_the_next_number() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, FREI);
    let mut ohne = schritt(LEKTION);
    ohne.as_object_mut().unwrap().remove("schritt");
    let e = rufe(&mut k, "brett_lege", ohne);
    assert!(e.fehler && e.text.contains("`brett_lesen`"), "{}", e.text);
}

/// VERTRAG-1: `aufgabe_stellen` answers with the task as an object; its ID is what the help and the
/// evidence take. The object is refused with a word where the ID is, never dropped.
#[test]
fn the_task_as_an_object_is_refused_with_where_its_id_is() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "aufgabe_stellen",
        json!({"lektion": LEKTION, "schritt": "s-ansatz"}),
    );
    let aufgabe = parse(&e.text)["aufgabe"].clone();
    for (name, eingabe) in [
        (
            "hinweis_geben",
            json!({"aufgabe": aufgabe, "weiss_nicht": true}),
        ),
        (
            "beleg_melden",
            json!({"aufgabe": aufgabe, "knoten": [crate::testhilfe::KNOTEN], "ergebnis": "richtig"}),
        ),
        ("hinweis_geben", json!({"weiss_nicht": true})),
    ] {
        let e = rufe(&mut k, name, eingabe);
        assert!(
            e.fehler && e.text.contains("`aufgabe.id`"),
            "{name}: {}",
            e.text
        );
    }
    let belege = lern_core::log::read_all(&w.vault().path("sitzungen"))
        .unwrap()
        .events;
    assert!(
        !belege.iter().any(|e| e["art"] == "tutor_beleg"),
        "nothing went in"
    );
}

/// VERTRAG-1: on the stage and the board a field in the wrong place is refused and the right one
/// named, and nothing goes out.
#[test]
fn a_field_in_the_wrong_place_is_refused_with_the_right_one() {
    let (_d, w) = beispiel();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("blatt3.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let mut k = kasten(&w, FREI);
    for (name, eingabe, richtig) in [
        (
            "zeige_pdf",
            json!({"quelle": "blatt3.pdf", "seite": 2, "bereich": {"x": 0, "y": 0.2, "b": 1, "h": 0.3}}),
            "`markiere.bereich`",
        ),
        (
            "zeige_pdf",
            json!({"quelle": "blatt3.pdf", "text": "Aufgabe 2"}),
            "`markiere.text`",
        ),
        ("zeige_lektion", json!({"lektion": LEKTION}), "`id`"),
        ("zeige_applet", json!({"ziel": "test-feder"}), "`key`"),
        ("brett_lesen", json!({"id": "x"}), "`brett`"),
    ] {
        let e = rufe(&mut k, name, eingabe);
        assert!(e.fehler && e.text.contains(richtig), "{name}: {}", e.text);
    }
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());
}

/// 0.6, P2 (test points 30 and 31): the tutor sets a note on a page of a PDF and answers in a
/// note he was asked in; both are in the file, with the original kept and a line in the log.
#[test]
fn the_tutor_sets_a_note_in_a_pdf_and_answers_in_the_note_he_was_asked_in() {
    use lern_core::pdf_notizen;
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let ordner = tempfile::tempdir().unwrap();
    let original = include_bytes!("../../../lern-core/src/testvault/blatt-optik.pdf");
    std::fs::write(ordner.path().join("Skript.pdf"), original).unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let notizen =
        || pdf_notizen::liste(&std::fs::read(ordner.path().join("Skript.pdf")).unwrap()).unwrap();
    let mut k = kasten(&w, FREI);

    // A dry run and a page that is not there write nothing.
    let wunsch = json!({"quelle": "Skript.pdf", "seite": 1, "text": "Hier ist wichtig: Brewster."});
    let mut trocken = wunsch.clone();
    trocken["trocken"] = json!(true);
    assert!(!rufe(&mut k, "pdf_notiz", trocken).fehler);
    let e = rufe(
        &mut k,
        "pdf_notiz",
        json!({"quelle": "Skript.pdf", "seite": 9, "text": "x"}),
    );
    assert!(e.fehler && e.text.contains("1 Seiten"), "{}", e.text);
    assert_eq!(
        std::fs::read(ordner.path().join("Skript.pdf")).unwrap(),
        original
    );

    let e = rufe(&mut k, "pdf_notiz", wunsch);
    assert!(!e.fehler, "{}", e.text);
    let gesetzt = notizen();
    assert_eq!(gesetzt.len(), 1);
    assert_eq!(gesetzt[0].text, "Hier ist wichtig: Brewster.");
    assert_eq!(gesetzt[0].wer, lern_core::bretter::Wer::Tutor);
    assert_eq!(parse(&e.text)["notiz"]["notiz"], gesetzt[0].notiz.as_str());
    assert_eq!(
        std::fs::read(ordner.path().join("Skript.original.pdf")).unwrap(),
        original
    );

    // He asks in a note of his own; the answer goes into that note.
    let frage = pdf_notizen::setze_in(
        w.vault(),
        "Skript.pdf",
        1,
        Some((0.4, 0.3)),
        "@Tutor woher kommt der Faktor 4π?",
        lern_core::bretter::Wer::Ich,
        |_| Ok(()),
    )
    .unwrap();
    let e = rufe(
        &mut k,
        "pdf_notiz",
        json!({"quelle": "Skript.pdf", "notiz": frage.notiz, "text": "Aus der Kugeloberfläche."}),
    );
    assert!(!e.fehler, "{}", e.text);
    let danach = notizen();
    assert_eq!(danach.len(), 2);
    assert_eq!(
        danach[1].text,
        "@Tutor woher kommt der Faktor 4π?\n\nTutor: Aus der Kugeloberfläche."
    );
    let e = rufe(
        &mut k,
        "pdf_notiz",
        json!({"quelle": "Skript.pdf", "notiz": "gibt-es-nicht", "text": "x"}),
    );
    assert!(e.fehler && e.text.contains("gibt es"), "{}", e.text);

    let log = lern_core::bretter::protokoll::lesen(w.vault(), None).unwrap();
    let feld = |z: &lern_core::log::Event, k: &str| {
        z.get(k).and_then(Value::as_str).unwrap_or("").to_string()
    };
    let zeilen: Vec<[String; 4]> = log
        .iter()
        .filter(|z| feld(z, "art").starts_with("wb_pdf_"))
        .map(|z| ["art", "notiz", "wer", "quelle"].map(|k| feld(z, k)))
        .collect();
    assert_eq!(
        zeilen,
        [
            ["wb_pdf_notiz", &gesetzt[0].notiz, "tutor", "Skript.pdf"].map(String::from),
            ["wb_pdf_antwort", &frage.notiz, "", "Skript.pdf"].map(String::from),
        ]
    );
}

/// 0.7, K3 (test points 6, 7, 27, 28): the check question names where to look, the open
/// questions are logged with what he knew, and the tutor hears which points are still empty.
#[test]
fn the_tutor_asks_a_check_question_and_open_ones_and_logs_what_he_knew() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"elemente": [{"art": "text", "text": "$v_g = \\frac{d\\omega}{dk}$"}],
            "block": {"art": "frei", "thema": "Wellenpaket", "schritte": [{"kachel": 1, "satz": "Das Paket läuft mit der Gruppe."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();
    let kachel = parse(&e.text)["elemente"][0].clone();
    let verlauf = |art: &str| -> Vec<Value> {
        lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett))
            .unwrap()
            .into_iter()
            .filter(|z| z["art"] == art)
            .map(|z| Value::Object(z.into_iter().collect()))
            .collect()
    };

    // Test point 6: one check question after the block, with the place to look.
    let kontrolle = json!({"brett": brett, "text": "Was läuft mit $v_g$?", "form": "kontrollfrage",
        "optionen": [{"text": "ein Berg"}, {"text": "das Paket"}], "richtig": 1,
        "nachsehen": {"kachel": kachel}});
    let e = rufe(&mut k, "frage_stellen", kontrolle.clone());
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(
        verlauf("wb_frage")[0]["nachsehen"],
        json!({"kachel": kachel})
    );
    assert_eq!(verlauf("wb_frage")[0]["form"], "kontrollfrage");
    let e = rufe(&mut k, "frage_stellen", kontrolle);
    assert!(e.fehler && e.text.contains("je Block"), "{}", e.text);

    // Test point 7: In eigenen Worten, the empty points come back.
    let e = rufe(
        &mut k,
        "frage_offen",
        json!({"brett": brett, "form": "eigene_worte", "text": "Was unterscheidet die beiden?",
            "punkte": ["Phase: ein Berg", "Gruppe: das Paket", "sie können verschieden sein"],
            "kachel": kachel}),
    );
    assert!(!e.fehler, "{}", e.text);
    let worte = parse(&e.text)["frage"].as_str().unwrap().to_string();
    assert_eq!(verlauf("wb_frage_offen")[0]["frage"], worte.as_str());
    let bewerte = |k: &mut TutorKasten, frage: &str, urteil: &str, punkt: Option<u64>| {
        let mut e = json!({"brett": brett, "frage": frage, "urteil": urteil, "text": "der Berg"});
        if let Some(p) = punkt {
            e["punkt"] = p.into();
        }
        rufe(k, "frage_bewerten", e)
    };
    let e = bewerte(&mut k, &worte, "allein", Some(0));
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["versuch"], 1);
    assert_eq!(
        parse(&e.text)["leer"],
        json!([{"punkt": 1, "text": "Gruppe: das Paket"}, {"punkt": 2, "text": "sie können verschieden sein"}])
    );
    let e = bewerte(&mut k, &worte, "nachfrage", Some(9));
    assert!(e.fehler && e.text.contains("Punkten 3"), "{}", e.text);

    // Test points 27, 28: Feynman and Was wäre wenn, one judgement per answer, attempts counted.
    for form in ["feynman", "was_waere_wenn"] {
        let e = rufe(
            &mut k,
            "frage_offen",
            json!({"brett": brett, "form": form, "text": "Aber wieso zerläuft es?"}),
        );
        assert!(!e.fehler, "{}", e.text);
        let frage = parse(&e.text)["frage"].as_str().unwrap().to_string();
        bewerte(&mut k, &frage, "korrigiert", None);
        let e = bewerte(&mut k, &frage, "allein", None);
        assert_eq!(parse(&e.text)["versuch"], 2, "{}", e.text);
        assert_eq!(parse(&e.text)["leer"], json!([]));
    }
    let urteile: Vec<_> = verlauf("wb_frage_bewertet")
        .iter()
        .map(|z| z["urteil"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(
        urteile,
        ["allein", "korrigiert", "allein", "korrigiert", "allein"]
    );
    let e = rufe(
        &mut k,
        "frage_offen",
        json!({"brett": brett, "form": "feynman", "text": "Wieso?", "punkte": ["a"]}),
    );
    assert!(e.fehler && e.text.contains("`punkte`"), "{}", e.text);
}

/// Z2, findings 7 and Z-E6: in the next turn the tutor no longer has the ID `frage_offen` gave
/// him (the chat carries no tool calls); without `frage` his judgement goes to the open question.
#[test]
fn the_tutor_judges_the_open_question_without_its_id() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"elemente": [{"art": "text", "text": "$v_g = \\frac{d\\omega}{dk}$"}],
            "block": {"art": "frei", "thema": "Wellenpaket", "schritte": [{"kachel": 1, "satz": "Das Paket läuft mit der Gruppe."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();
    let ohne_id = |k: &mut TutorKasten| {
        rufe(
            k,
            "frage_bewerten",
            json!({"brett": brett, "urteil": "allein", "punkt": 0, "text": "der Berg"}),
        )
    };
    let e = ohne_id(&mut k);
    assert!(
        e.fehler && e.text.contains("keine offene Frage"),
        "{}",
        e.text
    );
    let e = rufe(
        &mut k,
        "frage_offen",
        json!({"brett": brett, "form": "eigene_worte", "text": "Was unterscheidet die beiden?",
            "punkte": ["Phase: ein Berg", "Gruppe: das Paket"]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = ohne_id(&mut k);
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(
        parse(&e.text)["leer"],
        json!([{"punkt": 1, "text": "Gruppe: das Paket"}])
    );
    let e = rufe(
        &mut k,
        "frage_bewerten",
        json!({"brett": brett, "frage": Id::new().to_string(), "urteil": "allein", "punkt": 1}),
    );
    assert!(e.fehler && e.text.contains("ohne `frage`"), "{}", e.text);
}

/// Z2, test points 8 and 50: a question in between in a lesson gets no new tile and no check
/// question, only pointing at what lies; a block of the lesson carries its precision.
#[test]
fn in_a_lesson_a_question_in_between_only_points_and_a_block_carries_the_style() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = TutorKasten::neu(
        w.vault().clone(),
        &skills::waehle(FREI),
        chrono::Local::now().fixed_offset() - chrono::Duration::seconds(5),
    )
    .unwrap();
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"elemente": [{"art": "text", "text": "$v_g = \\frac{d\\omega}{dk}$"}],
            "block": {"art": "frei", "thema": "Wellenpaket", "schritte": [{"kachel": 1, "satz": "Das Paket läuft mit der Gruppe."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();
    let kachel = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let v = w.vault();
    let plan = Id::new().to_string();
    let jetzt = chrono::Local::now().fixed_offset();
    for e in [
        json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "lektion",
            "schritte": [{"titel": "Gruppe"}, {"titel": "Phase"}],
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "kurz"}}),
        json!({"art": "wb_schritt", "brett": brett, "plan": plan, "schritt": 0}),
    ] {
        lern_core::bretter::protokoll::schreibe(v, e.as_object().unwrap().clone(), jetzt).unwrap();
    }
    let neu = json!({"brett": brett, "elemente": [{"art": "text", "text": "Gruppe"}],
        "block": {"art": "was_ist_das", "thema": "Gruppe", "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Die Gruppe."}]}});
    let e = rufe(&mut k, "brett_block", neu.clone());
    assert!(!e.fehler, "{}", e.text);
    let kopf = lern_core::bretter::fuer_tutor(v, &brett).unwrap();
    // Calls below stamp with real time; stale `jetzt` sorts `wb_unterbrochen` before `wb_block` on a second rollover.
    lern_core::bretter::protokoll::unterbrochen(
        v,
        &kopf,
        None,
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    // KW4: one tile beside the main tile, never two.
    let zwei = json!({"brett": brett, "elemente": [{"art": "text", "text": "A"}, {"art": "text", "text": "B"}],
        "block": {"art": "was_ist_das", "thema": "Gruppe", "schritte": [{"kachel": 1, "satz": "A."}, {"kachel": 2, "satz": "B."}]}});
    let e = rufe(&mut k, "brett_block", zwei);
    assert!(
        e.fehler && e.text.contains("höchstens eine neue Kachel"),
        "{}",
        e.text
    );
    // PR #651, Prüfer 2, M1 (test points 42, 51): „mach das anders“ redraws with a new tile.
    let anders = json!({"brett": brett, "elemente": [{"art": "text", "text": "Gruppe als Skizze"}],
        "feedback": "Lieber als Skizze",
        "block": {"art": "was_ist_das", "thema": "Gruppe", "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Die Gruppe."}]}});
    let e = rufe(&mut k, "brett_block", anders);
    assert!(!e.fehler, "{}", e.text);
    lern_core::bretter::protokoll::unterbrochen(
        v,
        &kopf,
        None,
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    let zeigen = json!({"brett": brett,
        "block": {"schritte": [{"kachel": kachel, "satz": "Hier steht es."}]}});
    let e = rufe(&mut k, "brett_block", zeigen);
    assert!(!e.fehler, "{}", e.text);
    let kontrolle = json!({"brett": brett, "text": "Was läuft mit $v_g$?", "form": "kontrollfrage",
        "optionen": [{"text": "ein Berg"}, {"text": "das Paket"}], "richtig": 1,
        "nachsehen": {"kachel": kachel}});
    let e = rufe(&mut k, "frage_stellen", kontrolle);
    assert!(e.fehler && e.text.contains("Zwischenfrage"), "{}", e.text);
    // PR #651, Prüfer 1, 2 (test point 28): a „Was wäre wenn“ asked for, judged first, then its
    // consequence is drawn.
    lern_core::bretter::protokoll::unterbrochen(
        v,
        &kopf,
        None,
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    let e = rufe(
        &mut k,
        "frage_offen",
        json!({"brett": brett, "form": "was_waere_wenn", "text": "Und mit doppeltem $k$?"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(
        &mut k,
        "frage_bewerten",
        json!({"brett": brett, "urteil": "allein", "text": "schneller"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let folge = json!({"brett": brett, "elemente": [{"art": "text", "text": "$2k$"}],
        "block": {"art": "was_ist_das", "thema": "Folge", "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Doppelt."}]}});
    let e = rufe(&mut k, "brett_block", folge);
    assert!(!e.fehler, "{}", e.text);
    let bloecke: Vec<Value> = lern_core::bretter::protokoll::lesen(v, Some(&brett))
        .unwrap()
        .into_iter()
        .filter(|z| z["art"] == "wb_block")
        .map(|z| Value::Object(z.into_iter().collect()))
        .collect();
    assert_eq!(bloecke.len(), 5);
    assert_eq!(
        bloecke[0]["genauigkeit"], "normal",
        "default before the lesson"
    );
    assert!(bloecke
        .iter()
        .all(|b| b["dauer_ms"].as_u64().is_some_and(|d| d > 0)));
    assert_eq!(bloecke[1]["genauigkeit"], "kurz");
    assert_eq!(bloecke[2]["genauigkeit"], "kurz");
}

/// KW4: a tile laid in answer to his question in between lies beside the main tile, blue, joined
/// to it, numbered by the dot (1a, 1b) and carries his question; the lesson stays where it was.
#[test]
fn a_tile_for_his_question_lies_beside_the_main_tile_with_number_colour_and_line() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let v = w.vault();
    let jetzt = chrono::Local::now().fixed_offset();
    let alt = lern_core::bretter::whiteboards::anlegen_frei(v, "Wellen", None, jetzt).unwrap();
    let brett = alt.id.clone();
    let mut k = kasten(&w, FREI);
    let plan = Id::new().to_string();
    for e in [
        json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "lektion",
            "schritte": [{"titel": "Gruppe"}, {"titel": "Phase"}]}),
        json!({"art": "wb_schritt", "brett": brett, "plan": plan, "schritt": 0}),
    ] {
        lern_core::bretter::protokoll::schreibe(v, e.as_object().unwrap().clone(), jetzt).unwrap();
    }
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "Gruppe"}],
            "block": {"art": "was_ist_das", "thema": "Gruppe", "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Die Gruppe."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let haupt = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let kopf = lern_core::bretter::fuer_tutor(v, &brett).unwrap();
    let mut neben = Vec::new();
    for (frage, satz) in [
        ("Warum die Gruppe?", "Weil."),
        ("Und die Phase?", "Später."),
    ] {
        // The call below stamps with the real time: his question must not sort before the answer of
        // the round before when a second turns over (it did under load).
        let hier = chrono::Local::now().fixed_offset();
        lern_core::bretter::protokoll::unterbrochen(v, &kopf, Some(frage), hier).unwrap();
        let e = rufe(
            &mut k,
            "brett_block",
            json!({"brett": brett, "elemente": [{"art": "text", "text": satz, "unter": haupt}],
                "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": satz}]}}),
        );
        assert!(!e.fehler, "{}", e.text);
        neben.push(parse(&e.text)["elemente"][0].as_str().unwrap().to_string());
    }
    let log = lern_core::bretter::protokoll::lesen(v, Some(&brett)).unwrap();
    let n: Vec<_> = log
        .iter()
        .filter(|e| e["art"] == "wb_nebenkachel")
        .collect();
    assert_eq!(n.len(), 2);
    assert_eq!(
        (n[0]["nummer"].as_str(), n[1]["nummer"].as_str()),
        (Some("1a"), Some("1b"))
    );
    assert_eq!(n[0]["text"], "Warum die Gruppe?");
    assert_eq!(
        (n[0]["sorte"].as_str(), n[0]["an"].as_str()),
        (Some("frage"), Some(haupt.as_str()))
    );
    assert_eq!(n[1]["kachel"].as_str(), Some(neben[1].as_str()));
    let stand = lern_core::bretter::lesen(v, &brett).unwrap();
    for id in &neben {
        let el = &stand
            .elemente
            .iter()
            .find(|l| l.element["id"] == *id)
            .unwrap()
            .element;
        assert_eq!(el["farbe"], "blau");
        let h = &stand
            .elemente
            .iter()
            .find(|l| l.element["id"] == *haupt)
            .unwrap()
            .element;
        // Beside, not under it as the tutor said: the same top, further right.
        assert_eq!(el["y"], h["y"], "not where the tutor said");
        assert!(el["x"].as_f64() > h["x"].as_f64());
        assert!(stand
            .verbindungen
            .iter()
            .any(|c| c.von == haupt && c.nach == *id));
    }
    // The lesson is where it was: no new dot.
    assert_eq!(log.iter().filter(|e| e["art"] == "wb_schritt").count(), 1);
    // KW1: the way names them at their step.
    let weg = lern_core::bretter::plan::stand(v, &brett)
        .unwrap()
        .unwrap()
        .schritte[0]
        .weg
        .clone()
        .unwrap();
    assert_eq!(weg.nebenkacheln, neben);
    assert_eq!(weg.hauptkachel.as_deref(), Some(haupt.as_str()));
}

/// KW4, point 6: a check question in a lesson lies as a green card beside its tile, joined to it
/// and numbered; it is the `wb_frage`'s card (`frage`), so it is answered and judged as one.
#[test]
fn a_check_question_in_a_lesson_lies_as_a_card_beside_its_tile() {
    check_question_lies_as_a_card(true);
}

/// FX1, B1: the tutor is told to name the tile only in `nachsehen`, so a question without its own
/// `kachel` lies as a card too, beside the tile `nachsehen` names.
#[test]
fn a_check_question_without_kachel_takes_it_from_nachsehen() {
    check_question_lies_as_a_card(false);
}

fn check_question_lies_as_a_card(mit_kachel: bool) {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let v = w.vault();
    let jetzt = chrono::Local::now().fixed_offset();
    let brett = lern_core::bretter::whiteboards::anlegen_frei(v, "Wellen", None, jetzt)
        .unwrap()
        .id;
    let mut k = kasten(&w, FREI);
    let plan = Id::new().to_string();
    for e in [
        json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "lektion",
            "schritte": [{"titel": "Gruppe"}, {"titel": "Phase"}]}),
        json!({"art": "wb_schritt", "brett": brett, "plan": plan, "schritt": 1}),
    ] {
        lern_core::bretter::protokoll::schreibe(v, e.as_object().unwrap().clone(), jetzt).unwrap();
    }
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "Phase"}],
            "block": {"art": "was_ist_das", "thema": "Phase", "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Die Phase."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let haupt = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let e = rufe(&mut k, "frage_stellen", {
        let mut a = json!({"brett": brett, "text": "Was läuft mit $v_p$?", "form": "kontrollfrage",
                "optionen": [{"text": "die Phase"}, {"text": "das Paket"}], "richtig": 0,
                "nachsehen": {"kachel": haupt}});
        if mit_kachel {
            a["kachel"] = json!(haupt);
        }
        a
    });
    assert!(!e.fehler, "{}", e.text);
    assert!(parse(&e.text)["hinweis"]
        .as_str()
        .unwrap()
        .contains("als Karte"));
    let frage = parse(&e.text)["frage"].as_str().unwrap().to_string();
    let stand = lern_core::bretter::lesen(v, &brett).unwrap();
    let karte = stand
        .elemente
        .iter()
        .find(|l| l.element["art"] == "frage")
        .unwrap();
    assert_eq!(karte.element["frage"].as_str(), Some(frage.as_str()));
    assert_eq!(karte.element["farbe"], "gruen");
    let id = karte.element["id"].as_str().unwrap();
    assert!(stand
        .verbindungen
        .iter()
        .any(|c| c.von == haupt && c.nach == id));
    let log = lern_core::bretter::protokoll::lesen(v, Some(&brett)).unwrap();
    let n = log.iter().find(|e| e["art"] == "wb_nebenkachel").unwrap();
    assert_eq!(
        (
            n["sorte"].as_str(),
            n["nummer"].as_str(),
            n["kachel"].as_str()
        ),
        (Some("kontrollfrage"), Some("2a"), Some(id))
    );
}

/// KW9: an old tile fetched with `kachel_hole` lies beside the main tile as a copy, sand-coloured,
/// joined and numbered like the side tiles of a question; the old board stays as it was, and
/// without a running lesson nothing is laid.
#[test]
fn a_fetched_tile_lies_beside_the_main_tile_as_a_sand_coloured_copy() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let v = w.vault();
    let jetzt = chrono::Local::now().fixed_offset();
    let mut k = kasten(&w, FREI);
    // The old board with the tile that once helped.
    let alt = lern_core::bretter::whiteboards::anlegen_frei(v, "Früher", None, jetzt).unwrap();
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": alt.id, "elemente": [{"art": "text", "text": "Dreieck mit Strahlen"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Das Dreieck."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let alte_kachel = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let vorher = lern_core::bretter::lesen(v, &alt.id)
        .unwrap()
        .elemente
        .len();
    // The board of the lesson, with its block.
    let brett = lern_core::bretter::whiteboards::anlegen_frei(v, "Jetzt", None, jetzt)
        .unwrap()
        .id;
    let hole = json!({"brett": brett, "von_brett": alt.id, "kachel": alte_kachel});
    let e = rufe(&mut k, "kachel_hole", hole.clone());
    assert!(
        e.fehler && e.text.contains("laufenden Lektion"),
        "{}",
        e.text
    );
    let plan = Id::new().to_string();
    for ev in [
        json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "lektion",
            "schritte": [{"titel": "Gruppe"}, {"titel": "Phase"}]}),
        json!({"art": "wb_schritt", "brett": brett, "plan": plan, "schritt": 0}),
    ] {
        lern_core::bretter::protokoll::schreibe(v, ev.as_object().unwrap().clone(), jetzt).unwrap();
    }
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "Gruppe"}],
            "block": {"art": "was_ist_das", "thema": "Gruppe", "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Die Gruppe."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let haupt = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let e = rufe(&mut k, "kachel_hole", hole);
    assert!(!e.fehler, "{}", e.text);
    let neu = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let log = lern_core::bretter::protokoll::lesen(v, Some(&brett)).unwrap();
    let n: Vec<_> = log
        .iter()
        .filter(|e| e["art"] == "wb_nebenkachel")
        .collect();
    assert_eq!(n.len(), 1);
    assert_eq!(
        (
            n[0]["sorte"].as_str(),
            n[0]["nummer"].as_str(),
            n[0]["an"].as_str()
        ),
        (Some("erinnerung"), Some("1a"), Some(haupt.as_str()))
    );
    assert!(n[0].get("text").is_none());
    // KW9b: it names its origin and the day the old tile was laid (today, in this test).
    assert_eq!(n[0]["von_brett"], alt.id.as_str());
    assert_eq!(n[0]["von_kachel"], alte_kachel.as_str());
    assert_eq!(
        n[0]["am"].as_str(),
        Some(jetzt.format("%Y-%m-%d").to_string().as_str())
    );
    let stand = lern_core::bretter::lesen(v, &brett).unwrap();
    let kopie = &stand
        .elemente
        .iter()
        .find(|l| l.element["id"] == *neu)
        .unwrap()
        .element;
    assert_eq!(kopie["farbe"], "sand");
    assert_eq!(kopie["text"], "Dreieck mit Strahlen");
    assert_ne!(neu, alte_kachel);
    assert!(stand
        .verbindungen
        .iter()
        .any(|c| c.von == haupt && c.nach == neu));
    // A copy: the old board is as it was.
    assert_eq!(
        lern_core::bretter::lesen(v, &alt.id)
            .unwrap()
            .elemente
            .len(),
        vorher
    );
    // A tile that does not lie there is refused with its place named.
    let e = rufe(
        &mut k,
        "kachel_hole",
        json!({"brett": brett, "von_brett": alt.id, "kachel": "gibt-es-nicht"}),
    );
    assert!(
        e.fehler && e.text.contains("liegt keine Kachel"),
        "{}",
        e.text
    );
}

/// KW14: in the evening round the old tile comes without a lesson, free on the board, and his
/// answer to the question about it names the topic, so it counts as a review of it.
#[test]
fn the_evening_round_shows_an_old_tile_without_a_lesson_and_the_answer_names_the_topic() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let v = w.vault();
    let jetzt = chrono::Local::now().fixed_offset();
    let mut k = kasten(&w, FREI);
    let alt = lern_core::bretter::whiteboards::anlegen_frei(v, "Früher", None, jetzt).unwrap();
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": alt.id, "elemente": [{"art": "text", "text": "Dreieck mit Strahlen"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Das Dreieck."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let alte_kachel = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let brett = lern_core::bretter::whiteboards::anlegen_frei(v, "Abend", None, jetzt)
        .unwrap()
        .id;
    let e = rufe(
        &mut k,
        "kachel_hole",
        json!({"brett": brett, "von_brett": alt.id, "kachel": alte_kachel, "runde": true}),
    );
    assert!(!e.fehler, "{}", e.text);
    let neu = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let stand = lern_core::bretter::lesen(v, &brett).unwrap();
    let kopie = &stand
        .elemente
        .iter()
        .find(|l| l.element["id"] == *neu)
        .unwrap()
        .element;
    assert_eq!(kopie["text"], "Dreieck mit Strahlen");
    let e = rufe(
        &mut k,
        "frage_offen",
        json!({"brett": brett, "form": "feynman", "text": "Was zeigt das Dreieck?"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let thema = Id::new().to_string();
    let e = rufe(
        &mut k,
        "frage_bewerten",
        json!({"brett": brett, "urteil": "allein", "thema": thema}),
    );
    assert!(!e.fehler, "{}", e.text);
    let log = lern_core::bretter::protokoll::lesen(v, Some(&brett)).unwrap();
    let b = log
        .iter()
        .find(|e| e["art"] == "wb_frage_bewertet")
        .unwrap();
    assert_eq!(b["thema"], thema.as_str());
    // The list itself: a subject without anything forgotten says so.
    let e = rufe(&mut k, "vergessen", json!({"fach": FACH}));
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["themen"], json!([]));
    // KW14c: without `fach` the core picks it; with nothing forgotten anywhere it says so, with no
    // subject.
    let e = rufe(&mut k, "vergessen", json!({}));
    assert!(!e.fehler, "{}", e.text);
    let r = parse(&e.text);
    assert_eq!(r["themen"], json!([]));
    assert!(r["fach"].is_null(), "{r}");
}

/// Z3-K, test point 12: big topic from a full whiteboard opens a new whiteboard and takes the
/// just-started free plan (and its dots) along onto the new board.
#[test]
fn a_new_whiteboard_for_a_free_plan_takes_the_plan_along() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let v = w.vault();
    let jetzt = chrono::Local::now().fixed_offset();
    let alt = lern_core::bretter::whiteboards::anlegen_frei(v, "Voll", None, jetzt).unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": alt.id, "elemente": [{"art": "text", "text": "Alt"}],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": "Alt."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    // The log sorts by second: a plan stamped before the block above would sort before it.
    let jetzt = chrono::Local::now().fixed_offset();
    let z = lern_core::buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(lern_core::buehne::Befehl::Brett {
            brett: alt.id.clone(),
            titel: alt.titel.clone(),
        }),
        ..Default::default()
    };
    lern_core::buehne::zustand_schreiben(v, &z, jetzt).unwrap();
    lern_core::bretter::plan::plan_frei(
        v,
        &alt.id,
        "Daraus mache ich drei Schritte:\n1. Eins\n2. Zwei\n3. Drei",
        jetzt,
    )
    .unwrap();
    lern_core::bretter::plan::weiter(v, &alt.id, jetzt).unwrap();
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"neues_whiteboard": true,
            "elemente": [{"art": "text", "text": "Schritt eins"}],
            "block": {"art": "frei", "thema": "Großes Thema",
                "schritte": [{"kachel": 1, "satz": "Schritt eins."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let neu = parse(&e.text)["brett"].as_str().unwrap().to_string();
    assert_ne!(neu, alt.id);
    let stand = lern_core::bretter::plan::stand(v, &neu).unwrap().unwrap();
    assert_eq!(stand.ablauf, "frei");
    assert_eq!(stand.schritte.len(), 3);
    assert!(!stand.fertig);
    assert!(
        lern_core::bretter::plan::stand(v, &alt.id)
            .unwrap()
            .unwrap()
            .fertig
    );
}

/// 0.7, K7 (test point 29): before the lesson short multiple choice questions; one line names
/// them with the mark of the topic, and only start questions asked on this whiteboard.
#[test]
fn the_tutor_logs_the_questions_at_the_start_with_the_topic() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let brett = lern_core::bretter::anlegen(w.vault(), "Gauß", None, None, None)
        .unwrap()
        .id;
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "frage_stellen",
        json!({"brett": brett, "text": "Wie fällt $E$ einer Punktladung ab?", "form": "einstieg",
            "optionen": [{"text": "mit $1/r$"}, {"text": "mit $1/r^2$"}], "richtig": 1}),
    );
    assert!(!e.fehler, "{}", e.text);
    let mc = parse(&e.text)["frage"].as_str().unwrap().to_string();
    let e = rufe(
        &mut k,
        "frage_offen",
        json!({"brett": brett, "form": "eigene_worte", "text": "Das Gesetz von Gauß musst du können.",
            "punkte": ["Fluss durch die Fläche", "eingeschlossene Ladung"]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let offen = parse(&e.text)["frage"].as_str().unwrap().to_string();
    let quelle =
        json!({"datei": "01M75B3C08P1XPA7Z3DJ8FSSZ5", "seite": 12, "abschnitt": "2.3 Gauß"});
    let e = rufe(
        &mut k,
        "einstieg_festhalten",
        json!({"brett": brett, "fragen": [mc, "01M75B3C08P1XPA7Z3DJ8FSSZ6"], "quelle": quelle}),
    );
    assert!(
        e.fehler && e.text.contains("keine Frage am Anfang"),
        "{}",
        e.text
    );
    // Multiple choice only (16. 11.): the open question does not count.
    let e = rufe(
        &mut k,
        "einstieg_festhalten",
        json!({"brett": brett, "fragen": [mc, offen], "quelle": quelle}),
    );
    assert!(e.fehler && e.text.contains("offene"), "{}", e.text);
    let e = rufe(
        &mut k,
        "einstieg_festhalten",
        json!({"brett": brett, "fragen": [mc], "quelle": quelle,
            "plan": "01M75B3C08P1XPA7Z3DJ8FSSZ7"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
    let z = log.last().unwrap();
    assert_eq!(z["art"], "wb_einstieg");
    assert_eq!(z["fragen"], json!([mc]));
    assert_eq!(z["quelle"], quelle);
    // The plan comes from the core, not the tutor: no lesson runs on this board.
    assert!(z.get("plan").is_none(), "{z:?}");
    let gestellt = log.iter().find(|z| z["art"] == "wb_frage").unwrap();
    assert_eq!(gestellt["form"], "einstieg");
    // „Überspringen“ is a line too, without questions.
    let e = rufe(
        &mut k,
        "einstieg_festhalten",
        json!({"brett": brett, "uebersprungen": true}),
    );
    assert!(!e.fehler, "{}", e.text);
    let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
    assert_eq!(log.last().unwrap()["uebersprungen"], true);
}

/// 0.7, K5 (test point 9): what stuck goes into the history as three lists and the picture that
/// helped; a list with an empty point is refused and nothing is written.
#[test]
fn the_tutor_keeps_what_stuck_at_the_close() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"elemente": [{"art": "text", "text": "$dF = -S\\,dT - p\\,dV$"}],
            "block": {"art": "frei", "thema": "Maxwell", "schritte": [{"kachel": 1, "satz": "Das ist das Potential."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();
    // A free plan is no lesson or exercise, so the close names no plan (#644).
    lern_core::bretter::plan::plan_frei(
        w.vault(),
        &brett,
        "1. Potential\n2. Schwarz\n3. Vorzeichen",
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    let abschluss = json!({"brett": brett, "allein": ["Satz von Schwarz"], "mit_hilfe": ["das Potential wählen"],
        "offen": ["Vorzeichen in dF"], "gedankenbild": "Das Quadrat der Potentiale: ein Tausch je Kante."});
    let e = rufe(&mut k, "abschluss_festhalten", abschluss.clone());
    assert!(!e.fehler, "{}", e.text);
    let mut kaputt = abschluss;
    kaputt["offen"] = json!([""]);
    assert!(rufe(&mut k, "abschluss_festhalten", kaputt).fehler);
    let zeilen: Vec<_> = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett))
        .unwrap()
        .into_iter()
        .filter(|z| z["art"] == "wb_abschluss")
        .collect();
    assert_eq!(zeilen.len(), 1);
    assert_eq!(zeilen[0].get("plan"), None, "no plan ran");
    assert_eq!(zeilen[0]["mit_hilfe"], json!(["das Potential wählen"]));
    assert_eq!(
        zeilen[0]["gedankenbild"],
        "Das Quadrat der Potentiale: ein Tausch je Kante."
    );
}

/// 0.7, K6b (test point 31): „ich will Blatt 5 rechnen“ in the chat finds the sheet and leaves
/// the line the app opens the window of the exercise from; dry, it only names the sheet.
#[test]
fn the_tutor_starts_an_exercise_from_the_chat() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(drive.path().join("Blatt 5.pdf"), "%PDF").unwrap();
    let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "uebung_starten",
        json!({"text": "Blatt 7", "trocken": true}),
    );
    assert_eq!(parse(&e.text)["blaetter"], json!([]), "{}", e.text);
    let e = rufe(&mut k, "uebung_starten", json!({"text": "Blatt 7"}));
    assert!(e.fehler && e.text.contains("Kein Blatt"), "{}", e.text);
    let e = rufe(
        &mut k,
        "uebung_starten",
        json!({"text": "ich will Blatt 5 rechnen"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["blatt"], "Blatt 5.pdf");
    let log = lern_core::bretter::protokoll::lesen(w.vault(), None).unwrap();
    assert_eq!(
        log.iter().filter(|z| z["art"] == "wb_uebung_start").count(),
        1
    );
}

/// 0.8 K2 (test point 2): the tutor's verdict on his start goes through `ansatz_bewerten`; the
/// core writes `wb_ansatz` and answers with the first line on his path. Dry writes nothing.
#[test]
fn the_tutor_judges_his_start_at_an_exercise_part() {
    use lern_core::bretter::{plan, protokoll, uebung};
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(drive.path().join("Blatt 5.pdf"), "%PDF").unwrap();
    let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    let blatt = lern_core::dateien::dateien(w.vault(), vid).unwrap()[0]
        .kennung
        .to_string();
    let wunsch: uebung::UebungWunsch =
        serde_json::from_value(json!({"blatt": blatt, "theorie_zuerst": false, "selbst": true}))
            .unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let p = plan::plan_aus("Titel: Blatt 5\n1. Aufgabe 1: Berechne ΔS").unwrap();
    let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
        .unwrap()
        .kopf
        .id;
    uebung::weiter(w.vault(), &brett, jetzt).unwrap();
    let mut k = kasten(&w, FREI);
    let satz = "ΔS über dQ/T";
    let e = rufe(
        &mut k,
        "ansatz_bewerten",
        json!({"brett": brett, "stimmt": true, "satz": satz, "trocken": true}),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(
        &mut k,
        "ansatz_bewerten",
        json!({"brett": brett, "stimmt": true, "satz": satz}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert!(parse(&e.text)["hinweis"]
        .as_str()
        .unwrap()
        .contains("die erste Zeile"));
    let ansaetze: Vec<_> = protokoll::lesen(w.vault(), Some(&brett))
        .unwrap()
        .into_iter()
        .filter(|z| z["art"] == "wb_ansatz")
        .collect();
    assert_eq!(ansaetze.len(), 1);
    assert_eq!(ansaetze[0]["urteil"], "allein");
    assert_eq!(ansaetze[0]["satz"], satz);
    let e = rufe(
        &mut k,
        "ansatz_bewerten",
        json!({"brett": brett, "stimmt": true}),
    );
    assert!(e.fehler && e.text.contains("satz"), "{}", e.text);
}

/// Z2b-K, Z-E1: „Mach mir eine Lektion über das Gaußsche Gesetz“ in the chat. First the tutor
/// gets the sources the core found, for his question; on his choice the line for the app.
#[test]
fn the_tutor_starts_a_lesson_from_the_chat_with_the_sources_found() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(
        drive.path().join("Gaußsches Gesetz.md"),
        "Fluss gleich Ladung",
    )
    .unwrap();
    let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    let mut k = kasten(&w, FREI);
    let log = |w: &lern_core::Vault| {
        lern_core::bretter::protokoll::lesen(w, None)
            .unwrap()
            .into_iter()
            .filter(|z| z["art"] == "wb_lektion_start")
            .collect::<Vec<_>>()
    };
    let e = rufe(
        &mut k,
        "lektion_starten",
        json!({"was": "Gaußsches Gesetz"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["quellen"], json!(["Gaußsches Gesetz.md"]));
    assert!(log(w.vault()).is_empty(), "asking writes nothing");
    let e = rufe(
        &mut k,
        "lektion_starten",
        json!({"was": "Gaußsches Gesetz", "seite": "frei"}),
    );
    assert!(e.fehler, "{}", e.text);
    let e = rufe(
        &mut k,
        "lektion_starten",
        json!({"was": "Gaußsches Gesetz", "seite": "quellen"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let zeilen = log(w.vault());
    assert_eq!(zeilen.len(), 1);
    assert_eq!(zeilen[0]["seite"], "quellen");
    assert_eq!(zeilen[0]["was"], "Gaußsches Gesetz");
    assert_eq!(zeilen[0]["dateien"].as_array().unwrap().len(), 1);

    // Z4-K, Z-E1: when two sources fit and the learner picks only one, only that one is ticked.
    std::fs::write(
        drive.path().join("Gaußsches Gesetz Notizen.md"),
        "Fluss gleich Ladung",
    )
    .unwrap();
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    let e = rufe(
        &mut k,
        "lektion_starten",
        json!({"was": "Gaußsches Gesetz", "seite": "start", "quellen": ["Gaußsches Gesetz.md"]}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["quellen"], json!(["Gaußsches Gesetz.md"]));
    let letzte = log(w.vault()).pop().unwrap();
    assert_eq!(letzte["dateien"].as_array().unwrap().len(), 1);
}

/// Z4-K, test point 37: in a `zusammenfassen` block after an exercise/lesson where nothing went
/// wrong, the `falsch` tile's text comes from the log, overwriting any invented trap from the model.
#[test]
fn zusammenfassen_falsch_tile_comes_from_log_not_model_text() {
    use lern_core::bretter::plan::{self, LektionPlan, LektionWunsch, Naehe, Sprache, Stil};
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let wunsch = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: Stil {
            sprache: Sprache::Normal,
            naehe: Naehe::Genau,
            genauigkeit: lern_core::bretter::arten::Genauigkeit::Normal,
        },
    };
    let lektion: LektionPlan =
        serde_json::from_value(json!({"titel": "Gauß", "schritte": [{"titel": "Fluss"}]})).unwrap();
    let b = plan::beginne(w.vault(), &wunsch, &lektion, jetzt).unwrap();
    let brett = b.kopf.id.clone();
    plan::weiter(w.vault(), &brett, jetzt).unwrap();
    plan::weiter(w.vault(), &brett, jetzt).unwrap(); // wb_plan_ende

    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({
            "brett": brett,
            "elemente": [
                {"art": "text", "text": "Ansatz → Fluss → Ergebnis"},
                {"art": "text", "text": "$\\Phi = Q / \\varepsilon_0$"},
                {"art": "text", "text": "Symmetrie macht das Integral leicht."},
                {"art": "text", "text": "Falle: Vorzeichen vergessen!"},
                {"art": "text", "text": "Hülle fängt Feldlinien ein."}
            ],
            "block": {
                "art": "zusammenfassen",
                "schritte": [
                    {"kachel": 1, "teil": "weg", "satz": "Unser Weg."},
                    {"kachel": 2, "teil": "formeln", "satz": "Die Formel."},
                    {"kachel": 3, "teil": "erkenntnisse", "satz": "Die Erkenntnis."},
                    {"kachel": 4, "teil": "falsch", "satz": "Die Falle war das Vorzeichen."},
                    {"kachel": 5, "teil": "gedankenbild", "satz": "Das Bild."}
                ]
            }
        }),
    );
    assert!(!e.fehler, "{}", e.text);
    let stand = lern_core::bretter::lesen(w.vault(), &brett).unwrap();
    let texte: Vec<&str> = stand
        .elemente
        .iter()
        .filter_map(|l| l.element.get("text").and_then(Value::as_str))
        .collect();
    assert!(
        !texte.iter().any(|t| t.contains("Falle")),
        "model trap must not stand on board: {texte:?}"
    );
    assert!(
        texte.iter().any(|t| t.contains("Nichts")),
        "log-computed text must stand on board: {texte:?}"
    );
    let block_zeile = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett))
        .unwrap()
        .into_iter()
        .rev()
        .find(|z| z["art"] == "wb_block")
        .unwrap();
    let falsch_satz = block_zeile["schritte"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["teil"] == "falsch")
        .and_then(|s| s["satz"].as_str())
        .unwrap();
    assert!(
        !falsch_satz.contains("Falle") && falsch_satz.contains("Nichts"),
        "spoken `satz` of `falsch` step must come from log: {falsch_satz}"
    );
}

/// K4: while a lesson runs on the board, each question carries its plan; after its end none.
#[test]
fn a_question_in_a_lesson_carries_its_plan() {
    use lern_core::bretter::plan::{self, LektionPlan, LektionWunsch, Naehe, Sprache, Stil};
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let wunsch = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Wellenpakete".into(),
        stil: Stil {
            sprache: Sprache::Normal,
            naehe: Naehe::Genau,
            genauigkeit: lern_core::bretter::arten::Genauigkeit::Kurz,
        },
    };
    let lektion: LektionPlan =
        serde_json::from_value(json!({"titel": "Wellenpakete", "schritte": [{"titel": "Paket"}]}))
            .unwrap();
    let b = plan::beginne(w.vault(), &wunsch, &lektion, jetzt).unwrap();
    let brett = b.kopf.id.clone();
    let mut k = kasten(&w, FREI);
    // Z2b-K, test point 5: in a lesson a new tile comes with a kind, not `frei`.
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "Ein Paket"}],
            "block": {"art": "frei", "thema": "Wellenpaket", "schritte": [{"kachel": 1, "satz": "Ein Paket."}]}}),
    );
    assert!(e.fehler && e.text.contains("`block.art`"), "{}", e.text);
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "Ein Paket"}],
            "block": {"art": "formel_lesen", "thema": "Wellenpaket",
                "schritte": [{"kachel": 1, "teil": "formel", "satz": "Ein Paket."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let kachel = parse(&e.text)["elemente"][0].clone();
    let frage = |k: &mut TutorKasten| {
        let e = rufe(
            k,
            "frage_stellen",
            json!({"brett": brett, "text": "Was?", "form": "kontrollfrage", "richtig": 0,
                "optionen": [{"text": "ein Paket"}, {"text": "ein Berg"}], "nachsehen": {"kachel": kachel}}),
        );
        assert!(!e.fehler, "{}", e.text);
        let e = rufe(
            k,
            "frage_offen",
            json!({"brett": brett, "form": "feynman", "text": "Aber wieso?"}),
        );
        assert!(!e.fehler, "{}", e.text);
        let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
        let n = log.len();
        [
            log[n - 2].get("plan").cloned(),
            log[n - 1].get("plan").cloned(),
        ]
    };
    assert_eq!(frage(&mut k), [Some(json!(b.plan)), Some(json!(b.plan))]);
    plan::weiter(w.vault(), &brett, jetzt).unwrap();
    assert!(plan::weiter(w.vault(), &brett, jetzt)
        .unwrap()
        .contains("letzte"));
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "Noch eins"}],
            "block": {"art": "frei", "thema": "Wellenpaket", "schritte": [{"kachel": 1, "satz": "Noch eins."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(frage(&mut k), [None, None]);
    // The close carries the ended plan, set by the core whatever the tutor sends (#592, Soll 2).
    let e = rufe(
        &mut k,
        "abschluss_festhalten",
        json!({"brett": brett, "allein": [], "mit_hilfe": [], "offen": [], "plan": brett}),
    );
    assert!(!e.fehler, "{}", e.text);
    let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
    assert_eq!(log.last().unwrap()["plan"], json!(b.plan));
    // Z2b-K, Z-E4: the lists come from his answers in the log, not from the tutor's empty ones.
    // The check question he never answered and the open one without judgement are open; the
    // two asked after the end belong to no lesson (Vorab-Prüfung #677, S2).
    assert_eq!(log.last().unwrap()["offen"], json!(["Was?", "Aber wieso?"]));
}

#[test]
fn frage_stellen_shuffles_options_and_unlabeled_sketch_is_refused() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    // Unlabeled sketch (`pfad` without any `text` attached via `an`) is refused.
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"elemente": [{"art": "pfad", "b": 20, "h": 15, "d": "M0,0 L100,100"}],
            "block": {"art": "frei", "thema": "Doppelspalt", "schritte": [{"kachel": 1, "satz": "Der Doppelspalt."}]}}),
    );
    assert!(e.fehler && e.text.contains("Beschriftungen"), "{}", e.text);

    // Labeled sketch passes.
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"elemente": [
            {"art": "pfad", "b": 20, "h": 15, "d": "M0,0 L100,100"},
            {"art": "text", "text": "Spalt 1", "an": 1, "punkt": [50, 20]}
        ], "block": {"art": "frei", "thema": "Doppelspalt", "schritte": [{"kachel": 1, "satz": "Der Doppelspalt."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let brett = parse(&e.text)["brett"].as_str().unwrap().to_string();

    // Multiple questions with `richtig: 0` do not always land at index 0.
    let mut positionen = std::collections::BTreeSet::new();
    for i in 0..16 {
        let e = rufe(
            &mut k,
            "frage_stellen",
            json!({"brett": brett, "text": format!("Frage {i}?"), "richtig": 0,
                "optionen": [{"text": "Richtig"}, {"text": "Falsch 1"}, {"text": "Falsch 2"}, {"text": "Falsch 3"}]}),
        );
        assert!(!e.fehler, "{}", e.text);
        let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
        let letzte = log.last().unwrap();
        let idx = letzte["richtig"][0].as_u64().unwrap() as usize;
        assert_eq!(letzte["optionen"][idx]["text"], "Richtig");
        positionen.insert(idx);
    }
    assert!(positionen.len() > 1, "immer auf A: {positionen:?}");
}

/// 0.8, I1: the tutor writes the slip while he talks; the user presses nothing. Each answer
/// carries what the slip shows now; a question gets its number from the core.
#[test]
fn the_tutor_writes_and_ticks_off_the_slip_at_the_edge() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let brett = lern_core::bretter::anlegen(w.vault(), "Linsen", None, None, None)
        .unwrap()
        .id;
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "zettel_zeigen",
        json!({"brett": brett, "offen": true, "zettelart": "frage"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let mut ids = Vec::new();
    for (i, t) in ["Warum das Minus?", "Was, wenn g < f?"].iter().enumerate() {
        let e = rufe(
            &mut k,
            "zettel_eintrag",
            json!({"brett": brett, "zettelart": "frage", "text": t}),
        );
        assert!(!e.fehler, "{}", e.text);
        let a = parse(&e.text);
        assert_eq!(a["nummer"], i + 1);
        ids.push(a["eintrag"].as_str().unwrap().to_string());
    }
    let e = rufe(
        &mut k,
        "zettel_aendern",
        json!({"brett": brett, "eintrag": ids[0], "text": "Woher kommt das Minus?"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(
        parse(&e.text)["zettel"]["eintraege"][0]["text"],
        "Woher kommt das Minus?"
    );
    let mut zuletzt = String::new();
    for id in &ids {
        let e = rufe(
            &mut k,
            "zettel_abhaken",
            json!({"brett": brett, "eintrag": id}),
        );
        assert!(!e.fehler, "{}", e.text);
        zuletzt = e.text;
    }
    // All ticked off: in again by itself.
    assert_eq!(parse(&zuletzt)["zettel"]["offen"], false);
    // A wrong field the core refuses, with nothing written.
    let e = rufe(
        &mut k,
        "zettel_eintrag",
        json!({"brett": brett, "zettelart": "vorwissen", "text": "Brennweite", "stand": "halb"}),
    );
    assert!(e.fehler && e.text.contains("`stand`"), "{}", e.text);
}

/// 0.8, I3: prior knowledge at the start of a lesson logs his sentence, what was checked, and
/// what was skipped via `einstieg_festhalten` (together with `wb_einstieg` from 0.7), and
/// `zettel_abhaken` carries his sentence as `hinweis`.
#[test]
fn the_tutor_logs_prior_knowledge_sentence_checked_and_skipped() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let brett = lern_core::bretter::anlegen(w.vault(), "Linsen", None, None, None)
        .unwrap()
        .id;
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "zettel_eintrag",
        json!({"brett": brett, "zettelart": "vorwissen", "text": "Brennweite", "stand": "unsicher"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let id = parse(&e.text)["eintrag"].as_str().unwrap().to_string();
    let e = rufe(
        &mut k,
        "zettel_abhaken",
        json!({"brett": brett, "eintrag": id, "text": "von dir: „wo parallele Strahlen sich treffen“"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(
        parse(&e.text)["zettel"]["eintraege"][0]["hinweis"],
        "von dir: „wo parallele Strahlen sich treffen“"
    );
    let e = rufe(
        &mut k,
        "einstieg_festhalten",
        json!({
            "brett": brett,
            "satz": "Die Brennweite ist da, wo parallele Strahlen sich treffen.",
            "abgefragt": ["Brennweite"],
            "uebersprungene": ["Brechungsgesetz"],
        }),
    );
    assert!(!e.fehler, "{}", e.text);
    let log = lern_core::bretter::protokoll::lesen(w.vault(), Some(&brett)).unwrap();
    let z = log.last().unwrap();
    assert_eq!(z["art"], "wb_einstieg");
    assert_eq!(
        z["satz"],
        "Die Brennweite ist da, wo parallele Strahlen sich treffen."
    );
    assert_eq!(z["abgefragt"], json!(["Brennweite"]));
    assert_eq!(z["uebersprungene"], json!(["Brechungsgesetz"]));
}

/// 0.8.5, T1 (test point 3): the tutor reads the importance list of a subject and sets choices in
/// conversation (`wer: tutor`), for topics and task types, or resets back to the proposal.
#[test]
fn the_tutor_lists_and_sets_topic_importance_in_conversation() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);

    let e = rufe(&mut k, "wichtigkeiten", json!({"fach": FACH}));
    assert!(!e.fehler, "{}", e.text);
    let liste = parse(&e.text);
    assert_eq!(liste["themen"][0]["thema"], THEMA);
    assert_eq!(liste["themen"][0]["gewaehlt"], Value::Null);

    // Dry run writes nothing.
    let e = rufe(
        &mut k,
        "wichtigkeit_setzen",
        json!({"objekt": THEMA, "wert": "muss", "trocken": true}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["gespeichert"], false);
    let nach_trocken = parse(&rufe(&mut k, "wichtigkeiten", json!({"fach": FACH})).text);
    assert_eq!(nach_trocken["themen"][0]["gewaehlt"], Value::Null);

    // Set topic to `muss`.
    let e = rufe(
        &mut k,
        "wichtigkeit_setzen",
        json!({"objekt": THEMA, "wert": "muss"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["gespeichert"], true);
    let danach = parse(&rufe(&mut k, "wichtigkeiten", json!({"fach": FACH})).text);
    assert_eq!(danach["themen"][0]["wichtigkeit"], "muss");
    assert_eq!(danach["themen"][0]["gewaehlt"], "tutor");

    // Task type (`familie:<fach>:<name>`) works as well.
    let e = rufe(
        &mut k,
        "wichtigkeit_setzen",
        json!({"objekt": format!("familie:{FACH}:Federpendel"), "wert": "nicht_vergessen"}),
    );
    assert!(!e.fehler, "{}", e.text);

    // Omitting `wert` (or null) resets to the proposal.
    let e = rufe(&mut k, "wichtigkeit_setzen", json!({"objekt": THEMA}));
    assert!(!e.fehler, "{}", e.text);
    let zurueck = parse(&rufe(&mut k, "wichtigkeiten", json!({"fach": FACH})).text);
    assert_eq!(zurueck["themen"][0]["gewaehlt"], Value::Null);

    // Invalid object or value is refused by the core.
    assert!(
        rufe(
            &mut k,
            "wichtigkeit_setzen",
            json!({"objekt": "unbekannt", "wert": "muss"}),
        )
        .fehler
    );
    assert!(
        rufe(
            &mut k,
            "wichtigkeit_setzen",
            json!({"objekt": THEMA, "wert": "sehr_wichtig"}),
        )
        .fehler
    );
}

/// 0.8.5, T1 (test points 8, 12): at the close of a lesson the tutor writes at most five active
/// cards (`formel` or `mc`) without confirmation; the core enforces the lesson plan and the cap.
#[test]
fn the_tutor_writes_up_to_five_cards_at_lesson_close() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let brett = lern_core::bretter::anlegen(w.vault(), "Federpendel", None, None, None)
        .unwrap()
        .id;
    let mut k = kasten(&w, FREI);

    // Without a lesson plan on the whiteboard the core refuses.
    let e = rufe(
        &mut k,
        "karte_anlegen",
        json!({
            "brett": brett,
            "art": "formel",
            "thema": THEMA,
            "frage": "Kreisfrequenz Federpendel",
            "loesung": "$\\omega = \\sqrt{k/m}$",
        }),
    );
    assert!(e.fehler, "expected refusal without lesson plan: {}", e.text);

    // Start a lesson plan on the whiteboard.
    let mut ev = lern_core::log::Event::new();
    ev.insert("art".into(), json!("wb_plan"));
    ev.insert("brett".into(), json!(brett));
    ev.insert("plan".into(), json!(Id::new().to_string()));
    ev.insert("ablauf".into(), json!("lektion"));
    ev.insert("thema".into(), json!(THEMA));
    ev.insert("schritte".into(), json!([{"titel": "Herleitung"}]));
    lern_core::bretter::protokoll::schreibe(w.vault(), ev, jetzt()).unwrap();

    // Dry run writes nothing.
    let e = rufe(
        &mut k,
        "karte_anlegen",
        json!({
            "brett": brett,
            "art": "formel",
            "thema": THEMA,
            "frage": "Trockentest",
            "loesung": "$F = -kx$",
            "trocken": true,
        }),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["gespeichert"], false);

    // `variante` belongs to `variante_anlegen`, not `karte_anlegen`.
    let e = rufe(
        &mut k,
        "karte_anlegen",
        json!({
            "brett": brett,
            "art": "variante",
            "thema": THEMA,
            "frage": "x",
            "loesung": "y",
        }),
    );
    assert!(e.fehler, "{}", e.text);

    // Five cards succeed (mixing `formel` and `mc`), the sixth is refused by the core.
    for i in 0..5 {
        let eingabe = if i == 0 {
            json!({
                "brett": brett,
                "art": "mc",
                "thema": THEMA,
                "frage": "Wovon hängt die Frequenz ab?\n\n- [ ] Amplitude\n- [x] Federkonstante und Masse",
                "loesung": "Beim harmonischen Oszillator ist $\\omega$ unabhängig von der Amplitude.",
            })
        } else {
            json!({
                "brett": brett,
                "art": "formel",
                "thema": THEMA,
                "frage": format!("Formel {i}"),
                "loesung": format!("$F_{i} = -k x$"),
            })
        };
        let e = rufe(&mut k, "karte_anlegen", eingabe);
        assert!(!e.fehler, "card {i}: {}", e.text);
        let a = parse(&e.text);
        assert_eq!(a["gespeichert"], true);
        assert!(a["id"].as_str().is_some_and(|id| !id.is_empty()));
    }
    let sechste = rufe(
        &mut k,
        "karte_anlegen",
        json!({
            "brett": brett,
            "art": "formel",
            "thema": THEMA,
            "frage": "Sechste Karte",
            "loesung": "$T = 2\\pi/\\omega$",
        }),
    );
    assert!(
        sechste.fehler,
        "sixth card must be refused: {}",
        sechste.text
    );
}

/// 0.8.5, T1 (test point 12): the tutor writes an active variant for an existing task; the core
/// checks `bezug`, `aenderung` and the blocks.
#[test]
fn the_tutor_writes_variants_for_existing_tasks() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    pruefungen_anlegen(d.path());
    let mut k = kasten(&w, FREI);

    // Dry run writes nothing.
    let e = rufe(
        &mut k,
        "variante_anlegen",
        json!({
            "thema": THEMA,
            "bezug": format!("{OFFEN}#1"),
            "aenderung": "getauscht",
            "niveau": 2,
            "frage": "Gegeben ist T = 2 s, gesucht die Federkonstante k.",
            "ansatz": "Periodendauer $T = 2\\pi\\sqrt{m/k}$ nach $k$ umstellen.",
            "trocken": true,
        }),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["gespeichert"], false);
    assert!(lern_core::karten::varianten(w.vault()).unwrap().is_empty());

    // Real write creates an active variant visible to the chain.
    let e = rufe(
        &mut k,
        "variante_anlegen",
        json!({
            "thema": THEMA,
            "bezug": format!("{OFFEN}#1"),
            "aenderung": "getauscht",
            "niveau": 3,
            "frage": "Gegeben ist $T = 2\\,\\mathrm{s}$ und $m = 0{,}5\\,\\mathrm{kg}$. Wie groß ist $k$?",
            "ansatz": "Formel $T = 2\\pi\\sqrt{m/k}$ nach $k$ auflösen.",
            "loesung": "$k = 4\\pi^2 m / T^2$.",
        }),
    );
    assert!(!e.fehler, "{}", e.text);
    let id = parse(&e.text)["id"].as_str().unwrap().to_string();
    let varianten = lern_core::karten::varianten(w.vault()).unwrap();
    assert_eq!(varianten.len(), 1);
    assert_eq!(varianten[0].id, id);
    assert_eq!(varianten[0].niveau, 3);

    // Unknown task reference or bad `aenderung` is refused.
    assert!(
        rufe(
            &mut k,
            "variante_anlegen",
            json!({
                "thema": THEMA,
                "bezug": "01M61H2E000000000000000099#1",
                "aenderung": "grenzfall",
                "frage": "Was passiert für m -> 0?",
                "ansatz": "Grenzwert in $\\omega = \\sqrt{k/m}$ betrachten.",
            }),
        )
        .fehler
    );
    assert!(
        rufe(
            &mut k,
            "variante_anlegen",
            json!({
                "thema": THEMA,
                "bezug": format!("{OFFEN}#1"),
                "aenderung": "anders",
                "frage": "Frage",
                "ansatz": "Ansatz",
            }),
        )
        .fehler
    );
}

#[test]
fn the_subscription_profile_exposes_card_variant_and_importance_tools() {
    let namen: Vec<&str> = lern_core::profil::TUTOR
        .werkzeuge(&skills::waehle(FREI))
        .into_iter()
        .map(|w| w.name)
        .collect();
    for erwartet in [
        "wichtigkeiten",
        "wichtigkeit_setzen",
        "karte_anlegen",
        "variante_anlegen",
    ] {
        assert!(
            namen.contains(&erwartet),
            "{erwartet} missing in subscription profile"
        );
    }
}

/// 0.8.7, T1 (test point 5): the tutor creates to-dos on Home (`quelle: tutor`), with an optional
/// date; empty, too long, or invalid dates are refused and dry-run writes nothing.
#[test]
fn the_tutor_creates_todos_with_and_without_date() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);

    // Dry run validates and writes nothing.
    let e = rufe(
        &mut k,
        "todo_anlegen",
        json!({"text": "Altprüfung 2024 hochladen", "trocken": true}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["gespeichert"], false);
    assert!(lern_core::todo::offene(w.vault()).unwrap().is_empty());

    // Without date (Testpunkt 5).
    let e = rufe(
        &mut k,
        "todo_anlegen",
        json!({"text": "Altprüfung 2024 hochladen"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["gespeichert"], true);
    assert_eq!(a["todo"]["text"], "Altprüfung 2024 hochladen");
    assert_eq!(a["todo"]["bis"], Value::Null);
    assert_eq!(a["todo"]["vom_tutor"], true);

    // With date.
    let e = rufe(
        &mut k,
        "todo_anlegen",
        json!({"text": "Blatt 6 abgeben", "bis": "2026-11-06"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["todo"]["bis"], "2026-11-06");

    // Visible on Home (`todo::offene`), dated first.
    let offen = lern_core::todo::offene(w.vault()).unwrap();
    assert_eq!(offen.len(), 2);
    assert_eq!(offen[0].text, "Blatt 6 abgeben");
    assert_eq!(offen[0].bis, Some("2026-11-06".parse().unwrap()));
    assert!(offen[0].vom_tutor);
    assert_eq!(offen[1].text, "Altprüfung 2024 hochladen");
    assert!(offen[1].bis.is_none());
    assert!(offen[1].vom_tutor);

    // Refusals: empty, too long, bad date (also on dry run).
    assert!(rufe(&mut k, "todo_anlegen", json!({"text": "   "})).fehler);
    assert!(
        rufe(
            &mut k,
            "todo_anlegen",
            json!({"text": "x".repeat(lern_core::todo::MAX_TEXT_ZEICHEN + 1), "trocken": true}),
        )
        .fehler
    );
    assert!(
        rufe(
            &mut k,
            "todo_anlegen",
            json!({"text": "Blatt 6", "bis": "Freitag"}),
        )
        .fehler
    );
    assert_eq!(lern_core::todo::offene(w.vault()).unwrap().len(), 2);

    // 0.8.20, T1 (test point 10): a deadline of a subject; an unknown subject is refused.
    let e = rufe(
        &mut k,
        "todo_anlegen",
        json!({"text": "Blatt 11 abgeben", "bis": "2027-01-19", "fach": FACH}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["todo"]["fach"], FACH);
    assert!(
        rufe(
            &mut k,
            "todo_anlegen",
            json!({"text": "Blatt 12", "bis": "2027-01-26", "fach": "01M61H2E0000000000000000ZZ"}),
        )
        .fehler
    );
    let offen = lern_core::todo::offene(w.vault()).unwrap();
    assert_eq!(offen.len(), 3);
    assert!(offen
        .iter()
        .any(|t| t.fach.map(|f| f.to_string()) == Some(FACH.into())));
}

/// 0.8.20, T1 (test points 1, 12, 13, 30): the tutor reads the written plan, creates and changes
/// it only as a proposal (nothing in `plaene/` until the learner's click) and the computed plan of
/// 0.8.7 is gone.
#[test]
fn the_tutor_reads_the_plan_and_changes_it_only_as_a_proposal() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let plaene = d.path().join(lern_core::plan::ORDNER);
    let dateien = || std::fs::read_dir(&plaene).map_or(0, |r| r.count());

    // No plan yet: the answer says so instead of failing.
    let e = rufe(&mut k, "plan_lesen", json!({}));
    assert!(!e.fehler, "{}", e.text);
    let p = parse(&e.text);
    assert_eq!(p["plan"], Value::Null);
    assert_eq!(p["tag"], "2026-11-01");

    // A new plan without IDs: the server fills them, nothing lands in `plaene/`.
    let neu = json!({
        "titel": "Bis zur Prüfung",
        "wochen": [{
            "ab": "2026-11-02",
            "tage": {"2026-11-02": "ganz", "2026-11-03": "halb", "2026-11-06": "reise"},
            "faecher": [{"fach": FACH, "lerntage": 1.5, "posten": [
                {"thema": THEMA},
                {"text": "Skript 4.2 lesen"},
            ]}],
        }],
        "streichen": [{"text": "B-Teile"}],
    });
    let e = rufe(
        &mut k,
        "plan_vorschlagen",
        json!({"plan": neu, "grund": "Erster Plan", "trocken": true}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["gespeichert"], false);
    assert!(lern_core::plan::vorschlaege(w.vault()).unwrap().is_empty());

    let e = rufe(
        &mut k,
        "plan_vorschlagen",
        json!({"plan": neu, "grund": "Erster Plan", "bedacht": ["Freitag Heimfahrt"], "nachteile": ["Woche voll"]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["gespeichert"], true);
    assert_eq!(a["vergleich"]["neu"], true);
    assert_eq!(dateien(), 0, "a proposal never writes the plan");
    let offen = lern_core::plan::offene_vorschlaege(w.vault()).unwrap();
    assert_eq!(offen.len(), 1);
    assert_eq!(offen[0].id.to_string(), a["vorschlag"].as_str().unwrap());
    assert_eq!(offen[0].quelle.as_deref(), Some("tutor"));
    assert_eq!(offen[0].bedacht, vec!["Freitag Heimfahrt".to_string()]);
    assert_eq!(offen[0].nachher.posten().count(), 2);

    // The learner clicks "Übernehmen" in the app; now the tutor reads the plan with its numbers.
    lern_core::plan::vorschlag_uebernehmen(w.vault(), offen[0].id).unwrap();
    let e = rufe(&mut k, "plan_lesen", json!({"tag": "2026-11-03"}));
    assert!(!e.fehler, "{}", e.text);
    let p = parse(&e.text);
    assert_eq!(p["plan"]["titel"], "Bis zur Prüfung");
    assert_eq!(p["auslastung"]["verfuegbar"], 1.5);
    assert_eq!(p["fortschritt"]["posten_gesamt"], 2);
    // Today (a Sunday before the first week) the coming plan is read too.
    let heute = parse(&rufe(&mut k, "plan_lesen", json!({})).text);
    assert_eq!(heute["plan"]["id"], p["plan"]["id"]);

    // Change as a proposal: Tuesday becomes a free day; "Lassen" leaves the plan as it was.
    let mut geaendert = p["plan"].clone();
    geaendert["wochen"][0]["tage"]["2026-11-03"] = json!("frei");
    let e = rufe(
        &mut k,
        "plan_vorschlagen",
        json!({"plan": geaendert, "grund": "Dienstag frei"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["vergleich"]["neu"], false);
    assert_eq!(
        a["vergleich"]["wochen"][0]["tage_geaendert"][0]["nachher"],
        "frei"
    );
    let offen = parse(&rufe(&mut k, "plan_lesen", json!({})).text)["vorschlaege"].clone();
    assert_eq!(offen.as_array().unwrap().len(), 1);
    assert_eq!(offen[0]["vorschlag"], a["vorschlag"]);
    lern_core::plan::vorschlag_lassen(w.vault(), a["vorschlag"].as_str().unwrap().parse().unwrap())
        .unwrap();
    let p2 = parse(&rufe(&mut k, "plan_lesen", json!({"tag": "2026-11-03"})).text);
    assert_eq!(p2["plan"], p["plan"]);

    // Refusals write nothing: no change, a week not on a Monday, an unknown subject, no plan.
    let vorher = lern_core::plan::vorschlaege(w.vault()).unwrap().len();
    assert!(rufe(&mut k, "plan_vorschlagen", json!({"plan": p["plan"]})).fehler);
    let mut dienstag = p["plan"].clone();
    dienstag["wochen"][0]["ab"] = json!("2026-11-03");
    assert!(rufe(&mut k, "plan_vorschlagen", json!({"plan": dienstag})).fehler);
    let mut fremd = p["plan"].clone();
    fremd["wochen"][0]["faecher"][0]["fach"] = json!("01M61H2E0000000000000000ZZ");
    assert!(rufe(&mut k, "plan_vorschlagen", json!({"plan": fremd})).fehler);
    assert!(rufe(&mut k, "plan_vorschlagen", json!({})).fehler);
    assert_eq!(
        lern_core::plan::vorschlaege(w.vault()).unwrap().len(),
        vorher
    );
    assert_eq!(dateien(), 1);

    // The computed plan of 0.8.7 is gone with its tools.
    for alt in ["wochenplan", "plan_tag_aendern", "plan_tag_umlegen"] {
        assert!(
            rufe(&mut k, alt, json!({"tag": "2026-11-04"})).fehler,
            "{alt}"
        );
    }
}

/// 0.8.20, T1/T2 (test point 30): both API and subscription profile expose deadline, plan and
/// save-exam tools, and none of the computed plan of 0.8.7.
#[test]
fn the_subscription_profile_exposes_todo_and_plan_tools() {
    let namen: Vec<&str> = lern_core::profil::TUTOR
        .werkzeuge(&skills::waehle(FREI))
        .into_iter()
        .map(|w| w.name)
        .collect();
    for erwartet in [
        "todo_anlegen",
        "plan_lesen",
        "plan_vorschlagen",
        "aufsparen_vorschlagen",
        "zuruecksetzen_vorschlagen",
    ] {
        assert!(
            namen.contains(&erwartet),
            "{erwartet} missing in subscription profile"
        );
    }
    for alt in ["wochenplan", "plan_tag_aendern", "plan_tag_umlegen"] {
        assert!(!namen.contains(&alt), "{alt} still there");
    }
}

/// 0.8.20, T2 (test points 23, 30): the tutor proposes saving past exams; the file stays open
/// until the learner confirms, after which the tutor cannot read it either.
#[test]
fn the_tutor_proposes_saving_exams_without_changing_them_until_confirmed() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    pruefungen_anlegen(d.path());
    let mut k = kasten(&w, FREI);

    // Dry-run checks without writing.
    let e = rufe(
        &mut k,
        "aufsparen_vorschlagen",
        json!({"fach": "tm", "pruefungen": [OFFEN], "grund": "neueste Prüfung", "trocken": true}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["gespeichert"], false);
    assert!(lern_core::fachformat::aufsparen_offen(w.vault())
        .unwrap()
        .is_empty());

    // Real proposal lands in `journal/` with `quelle: tutor`; exam stays readable until confirmed.
    let e = rufe(
        &mut k,
        "aufsparen_vorschlagen",
        json!({"fach": FACH, "pruefungen": [OFFEN], "grund": "neueste Prüfung"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["gespeichert"], true);
    let offen = lern_core::fachformat::aufsparen_offen(w.vault()).unwrap();
    assert_eq!(offen.len(), 1);
    assert_eq!(offen[0].quelle.as_deref(), Some("tutor"));
    assert_eq!(offen[0].pruefungen[0].to_string(), OFFEN);

    // Already kept back or empty is refused.
    assert!(
        rufe(
            &mut k,
            "aufsparen_vorschlagen",
            json!({"fach": FACH, "pruefungen": [VERDECKT]}),
        )
        .fehler
    );
    assert!(
        rufe(
            &mut k,
            "aufsparen_vorschlagen",
            json!({"fach": FACH, "pruefungen": []}),
        )
        .fehler
    );

    // Learner confirms in app -> exam is now hidden from the tutor too.
    lern_core::fachformat::aufsparen_uebernehmen(w.vault(), offen[0].vorschlag).unwrap();
    let mut k2 = kasten(&w, FREI);
    assert!(rufe(&mut k2, "lies", json!({"id": OFFEN})).fehler);
}

/// 0.8.22 T1, test points 8 and 9: the tutor of the app only proposes a reset; no tool of his
/// resets, and the proposal changes nothing until the learner decides.
#[test]
fn the_tutor_proposes_a_reset_and_cannot_reset_himself() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "zuruecksetzen_vorschlagen",
        json!({"fach": FACH, "vor": "2026-12-01", "grund": "Die alten Karten passen nicht mehr."}),
    );
    assert!(!e.fehler, "{}", e.text);
    let offen = lern_core::zuruecksetzen::vorschlaege(w.vault()).unwrap();
    assert_eq!(offen.len(), 1);
    assert_eq!(offen[0].quelle.as_deref(), Some("tutor"));
    assert!(lern_core::zuruecksetzen::liste(w.vault())
        .unwrap()
        .is_empty());
    for name in [
        "zuruecksetzen",
        "zuruecksetzen_ausfuehren",
        "lernstand_zuruecksetzen",
    ] {
        assert!(rufe(&mut k, name, json!({})).fehler, "{name}");
    }
    assert!(lern_core::zuruecksetzen::liste(w.vault())
        .unwrap()
        .is_empty());
    let namen: Vec<&str> = skills::werkzeuge().map(|w| w.name).collect();
    assert!(namen
        .iter()
        .filter(|n| n.contains("zuruecksetzen"))
        .all(|n| *n == "zuruecksetzen_vorschlagen"));
}

/// 0.8.21 T1a, test points 7, 16, 25 and 26: the tools of the solution sheet are the same for
/// the tutor of the app and for the bridge, one method each. A line without his word is
/// refused with the same reason on both ways; a line he said stands on the sheet with its
/// `herkunft`; „Zeitdruck“ is counted; `wo_bin_ich` names the open exercise.
#[test]
fn the_tools_of_the_solution_sheet_are_the_same_in_the_app_and_on_the_bridge() {
    use lern_core::bretter::{plan, uebung};
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(drive.path().join("Blatt 5.pdf"), "%PDF").unwrap();
    let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    let blatt = lern_core::dateien::dateien(w.vault(), vid).unwrap()[0]
        .kennung
        .to_string();
    let wunsch: uebung::UebungWunsch =
        serde_json::from_value(json!({"blatt": blatt, "theorie_zuerst": false, "selbst": true}))
            .unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let p = plan::plan_aus(
        "Titel: Blatt 5\n1. Aufgabe 1: Isotherm\n   - a) Zeige\n   - b) Berechne ΔS\n2. Aufgabe 2: Carnot",
    )
    .unwrap();
    let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
        .unwrap()
        .kopf
        .id;
    uebung::weiter(w.vault(), &brett, jetzt).unwrap();
    let mut app = kasten(&w, FREI);
    let bruecke = crate::schreiben::Wunsch {
        client: Some("claude.ai".into()),
        ..Default::default()
    };

    // wo_bin_ich knows the exercise, on both ways.
    let wo = parse(&rufe(&mut app, "wo_bin_ich", json!({})).text);
    assert_eq!(wo["uebung"]["brett"], brett.as_str());
    assert!(wo["uebung"]["teilaufgabe"]
        .as_str()
        .unwrap()
        .contains("Zeige"));
    assert_eq!(parse(&w.wo_bin_ich().unwrap())["uebung"], wo["uebung"]);

    // Without his word: refused, the same reason both ways, nothing on the sheet.
    let zeile = json!({"art": "formel", "formel": "$pV = nRT$", "herkunft": "angesagt"});
    let e = json!({"zeile": zeile, "sprache": "en",
        "abschnitt": {"art": "gegeben", "aufgabe": "1", "teil": "a"}});
    let a = rufe(&mut app, "loesungsblatt_schreiben", e.clone());
    assert!(
        a.fehler && a.text.contains("keine Zeile angesagt"),
        "{}",
        a.text
    );
    let b = w.loesungsblatt_schreiben(&e, &bruecke).unwrap_err();
    assert_eq!(a.text, b);
    assert!(uebung::blatt::zum_brett(w.vault(), &brett)
        .unwrap()
        .is_none());

    // He says it (bridge), the tutor of the app writes it; without `brett`: the open one.
    w.zeile_angesagt(&json!({"satz": "pV = nRT"}), &bruecke)
        .unwrap();
    let a = rufe(&mut app, "loesungsblatt_schreiben", e.clone());
    assert!(!a.fehler, "{}", a.text);
    let id = parse(&a.text)["zeile"].as_str().unwrap().to_string();
    // And the other way round.
    let a = rufe(&mut app, "zeile_angesagt", json!({"satz": "T = 300 K"}));
    assert!(!a.fehler, "{}", a.text);
    let e2 = json!({"zeile": {"art": "satz", "text": "$T = 300\\,K$", "herkunft": "angesagt"}});
    w.loesungsblatt_schreiben(&e2, &bruecke).unwrap();
    let lb = uebung::blatt::zum_brett(w.vault(), &brett)
        .unwrap()
        .unwrap();
    let z = &lb.abschnitte[0].zeilen;
    assert_eq!(z.len(), 2);
    assert_eq!(z[0].id.to_string(), id);
    assert!(z
        .iter()
        .all(|z| z.fassung.herkunft == lern_core::loesungsblatt::Herkunft::Angesagt));

    // A hint of the tutor's at the line.
    let a = rufe(
        &mut app,
        "loesungsblatt_hinweis",
        json!({"zeile": id, "ausschnitt": "nRT", "text": "$n$ in mol"}),
    );
    assert!(!a.fehler, "{}", a.text);

    // „Zeitdruck“ in the app, counted; the bridge sees the same state.
    let a = rufe(&mut app, "uebung_zeitdruck", json!({}));
    assert!(parse(&a.text)["auftrag"]
        .as_str()
        .unwrap()
        .contains("Zeitdruck"));
    let t_app = rufe(&mut app, "uebung_teilaufgaben", json!({})).text;
    let t_bruecke = w.uebung_teilaufgaben(&json!({"brett": brett})).unwrap();
    assert_eq!(t_app, t_bruecke);
    let t = parse(&t_app)["teilaufgaben"].clone();
    assert_eq!(t[0]["zeitdruck"], true);
    assert_eq!(t[0]["ansatz"], "gezeigt");

    // The calculator: number and unit from the code, same on the bridge.
    let r = json!({"ausdruck": "m*g*h", "werte": {"m": "2 kg", "g": "9.81 m/s^2", "h": "10 m"}, "ziel": "J"});
    let a = rufe(&mut app, "rechnen", r.clone());
    assert!(!a.fehler, "{}", a.text);
    assert_eq!(a.text, w.rechnen(&r).unwrap());
    let v = parse(&a.text);
    assert!((v["wert"].as_f64().unwrap() - 196.2).abs() < 1e-9, "{v}");
    assert_eq!(v["einheit"], "J");
    let i = json!({"ausdruck": "x^2", "variable": "x", "von": "0", "bis": "3 m"});
    let a = rufe(&mut app, "rechnen", i);
    assert!(!a.fehler, "{}", a.text);
    assert!((parse(&a.text)["wert"].as_f64().unwrap() - 9.0).abs() < 1e-6);
    // Wrong units and missing bounds are refused with a reason.
    let a = rufe(
        &mut app,
        "rechnen",
        json!({"ausdruck": "m*g", "werte": {"m": "2 kg", "g": "9.81 m/s^2"}, "ziel": "m"}),
    );
    assert!(a.fehler, "{}", a.text);
    let a = rufe(
        &mut app,
        "rechnen",
        json!({"ausdruck": "x", "variable": "x", "von": "0"}),
    );
    assert!(a.fehler && a.text.contains("`bis`"), "{}", a.text);
    // #2269: a rearrangement A → B step by step, every step checked by the code.
    let u = json!({"schritte": ["(a+b)^2", "a^2 + 2 a b + b^2", "a^2 + a b + b^2"], "symbole": ["a", "b"]});
    let a = rufe(&mut app, "rechnen", u.clone());
    assert!(!a.fehler, "{}", a.text);
    assert_eq!(a.text, w.rechnen(&u).unwrap());
    let s = parse(&a.text)["schritte"].clone();
    assert_eq!(s[0]["ergebnis"], "richtig", "{s}");
    assert_eq!(s[1]["ergebnis"], "falsch", "{s}");
    assert_eq!(
        (s[1]["von"].clone(), s[1]["nach"].clone()),
        (json!(2), json!(3)),
        "{s}"
    );
    // Lines `zeitdruck` pass now; dry writes nothing.
    let e3 = json!({"zeile": {"art": "ergebnis", "formel": "$\\Delta S = nR\\ln 2$",
        "stufe": "schluss", "herkunft": "zeitdruck"}, "trocken": true});
    let a = rufe(&mut app, "loesungsblatt_schreiben", e3);
    assert!(!a.fehler && parse(&a.text)["trocken"] == true, "{}", a.text);

    // Help only on his word; a stage he names.
    let a = rufe(&mut app, "uebung_hilfe", json!({"stufe": 9}));
    assert!(a.fehler && a.text.contains("Stufen 1 bis 4"), "{}", a.text);
}

/// Feedback 4. 12. (#1332): a `vmatrix` under the title „Matrix“ is built, since it can be a
/// characteristic polynomial, and the answer carries the hint for the model.
#[test]
fn a_vmatrix_tile_called_matrix_is_built_with_a_hint() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "kachel_bauen",
        json!({"titel": "Beispielmatrix", "x": 0, "y": 0, "b": 40, "h": 30,
            "html": r"<p>$\begin{vmatrix}1&2\\3&4\end{vmatrix}$</p>"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert!(parse(&e.text)["hinweis"]
        .as_str()
        .unwrap()
        .contains("pmatrix"));
}

#[test]
fn formulas_of_one_brett_lege_stand_as_rows_of_one_tile() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let mut k = kasten(&w, FREI);
    let f = |formel: &str| json!({"art": "formel", "formel": formel, "herkunft": "hergeleitet"});
    // On a lesson's board (Übung, test 0.8.20): three statements explained together.
    let e = rufe(
        &mut k,
        "brett_lege",
        json!({"lektion": LEKTION, "elemente": [
            f("$\\hat E = i(a - a^\\dagger)$"), f("$[a, a^\\dagger] = 1$"), f("$\\Delta E \\ge 1/2$"),
        ]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["zusammengefasst"].as_array().unwrap().len(), 2, "{a}");
    let st = lern_core::bretter::lesen(w.vault(), a["brett"].as_str().unwrap()).unwrap();
    assert_eq!(st.elemente.len(), 1);
    let el = &st.elemente[0].element;
    assert_eq!(el["id"], a["elemente"][0]);
    assert_eq!(el["zeilen"].as_array().unwrap().len(), 3);
    assert_eq!(a["kachel"], a["elemente"][0]);
    assert!(a.get("rechnung").is_none());
    assert_eq!(el["zeilen"][1]["formel"], "$[a, a^\\dagger] = 1$");

    // On a free board, statements without a relation fold too; the first placed keeps them single.
    let e = rufe(
        &mut k,
        "brett_lege",
        json!({"brett": "01M75B3740M9S346Q3D25VT4F5", "elemente": [f("$\\hat n$"), f("$a^\\dagger a$")]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    let brett = a["brett"].as_str().unwrap().to_string();
    let st = lern_core::bretter::lesen(w.vault(), &brett).unwrap();
    assert!(st.fach.is_none() && st.thema.is_none() && st.lektion.is_none());
    let erste = a["elemente"][0].clone();
    let el = &st
        .elemente
        .iter()
        .find(|l| l.element["id"] == erste)
        .unwrap()
        .element;
    assert_eq!(el["zeilen"].as_array().unwrap().len(), 2);
    let vorher = st.elemente.len();
    let e = rufe(
        &mut k,
        "brett_lege",
        json!({"brett": brett, "elemente": [
            {"art": "formel", "formel": "$a$", "herkunft": "hergeleitet", "neben": erste},
            f("$b$"),
        ]}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert!(parse(&e.text).get("zusammengefasst").is_none());
    let st = lern_core::bretter::lesen(w.vault(), &brett).unwrap();
    assert_eq!(st.elemente.len(), vorher + 2);
}

#[test]
fn relations_laid_through_the_bridge_grow_one_calculation_despite_their_marks() {
    // The bridge marks every formula with an origin (K3); WB2 used to keep marked ones single,
    // so over the bridge nothing ever folded.
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    bruecke::schreiben_setzen(w.vault(), false).unwrap();
    let mut k = kasten(&w, FREI);
    let f = |formel: &str| json!({"art": "formel", "formel": formel, "herkunft": "hergeleitet"});
    let e = rufe(
        &mut k,
        "brett_lege",
        json!({"brett": "01M75B3740M9S346Q3D25VT4F5", "elemente": [f("$F = m a$"), f("$a = F / m$")]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let a = parse(&e.text);
    assert_eq!(a["zusammengefasst"].as_array().unwrap().len(), 2, "{a}");
    let st = lern_core::bretter::lesen(w.vault(), "01M75B3740M9S346Q3D25VT4F5").unwrap();
    let r = &st.elemente.last().unwrap().element;
    assert_eq!(r["art"], "rechnung");
    let zeilen = r["zeilen"].as_array().unwrap();
    assert_eq!(zeilen.len(), 2);
    assert!(zeilen.iter().all(|z| z["marke"].is_string()), "{r:?}");
}

/// KW6: the order of a tile comes back at once, the tutor lays nothing, and the order stands in
/// the log with the main tile it lies beside and his question; outside a question in between
/// the tool says no.
#[test]
fn kachel_auftrag_logs_the_order_and_lays_nothing() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let v = w.vault();
    let jetzt = chrono::Local::now().fixed_offset();
    let alt = lern_core::bretter::whiteboards::anlegen_frei(v, "Wellen", None, jetzt).unwrap();
    let brett = alt.id.clone();
    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "kachel_auftrag",
        json!({"brett": brett, "was": "Eine Skizze"}),
    );
    assert!(e.fehler, "no lesson, no question: {}", e.text);
    let plan = Id::new().to_string();
    for e in [
        json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "lektion",
            "schritte": [{"titel": "Gruppe"}, {"titel": "Phase"}]}),
        json!({"art": "wb_schritt", "brett": brett, "plan": plan, "schritt": 0}),
    ] {
        lern_core::bretter::protokoll::schreibe(v, e.as_object().unwrap().clone(), jetzt).unwrap();
    }
    let e = rufe(
        &mut k,
        "brett_block",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "Gruppe"}],
            "block": {"art": "was_ist_das", "thema": "Gruppe", "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Die Gruppe."}]}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let haupt = parse(&e.text)["elemente"][0].as_str().unwrap().to_string();
    let kopf = lern_core::bretter::fuer_tutor(v, &brett).unwrap();
    let hier = chrono::Local::now().fixed_offset();
    lern_core::bretter::protokoll::unterbrochen(v, &kopf, Some("Warum die Gruppe?"), hier).unwrap();
    let vorher = lern_core::bretter::lesen(v, &brett).unwrap().elemente.len();
    let e = rufe(
        &mut k,
        "kachel_auftrag",
        json!({"brett": brett, "was": "Die Gruppe als Skizze"}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(parse(&e.text)["bestellt"], true);
    assert_eq!(
        lern_core::bretter::lesen(v, &brett).unwrap().elemente.len(),
        vorher,
        "the tutor lays nothing"
    );
    let offen = lern_core::bretter::bau::offene(v, &brett, jetzt).unwrap();
    assert_eq!(offen.len(), 1);
    assert_eq!(offen[0].an.as_deref(), Some(haupt.as_str()));
    assert_eq!(offen[0].frage.as_deref(), Some("Warum die Gruppe?"));
}

/// PA3: a skill the place left out comes with `faehigkeit_holen`: its text now, its tools for the
/// next round. Only skills that may be left out, and a tool not yet fetched stays refused.
#[test]
fn a_fetched_skill_brings_its_tools() {
    let (_d, w) = beispiel();
    let mut k = kasten(&w, &["frei", "lernstunde"]);
    let namen =
        |k: &TutorKasten| -> Vec<String> { k.werkzeuge().into_iter().map(|w| w.name).collect() };
    assert!(!namen(&k).contains(&"loesungsblatt_schreiben".to_string()));
    let e = rufe(&mut k, "uebung_hilfe", json!({}));
    assert_eq!(e.text, ZU);
    let e = rufe(&mut k, "faehigkeit_holen", json!({"name": "uebung"}));
    assert!(!e.fehler, "{}", e.text);
    let v = parse(&e.text);
    assert!(v["anleitung"]
        .as_str()
        .unwrap()
        .contains(skills::UEBUNGSBLATT.trim()));
    let da = namen(&k);
    assert!(
        da.contains(&"loesungsblatt_schreiben".to_string()),
        "{da:?}"
    );
    assert!(da.contains(&"brett_block".to_string()), "kept: {da:?}");
    let vorher = da.len();
    // Twice is the same.
    rufe(&mut k, "faehigkeit_holen", json!({"name": "uebung"}));
    assert_eq!(namen(&k).len(), vorher);
    let e = rufe(&mut k, "faehigkeit_holen", json!({"name": "lernstunde"}));
    assert!(e.fehler, "{}", e.text);
}

#[test]
fn faehigkeit_holen_respektiert_profil_klassen() {
    let (_d, w) = beispiel();
    let nur_lesen = lern_core::profil::Profil {
        name: "nur-lesen",
        klassen: &[Klasse::Lesen],
    };
    let mut k = kasten(&w, &["frei", "lernstunde"]).mit_profil(&nur_lesen);

    let e = rufe(&mut k, "faehigkeit_holen", json!({"name": "uebung"}));
    assert!(!e.fehler, "{}", e.text);
    let antwort = parse(&e.text);
    let gemeldet: Vec<&str> = antwort["werkzeuge"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        gemeldet
            .iter()
            .all(|name| skills::werkzeug(name).is_some_and(|w| w.klasse == Klasse::Lesen)),
        "returned tools must stay within Klasse::Lesen: {gemeldet:?}"
    );
    assert!(
        !gemeldet.contains(&"loesungsblatt_schreiben"),
        "{gemeldet:?}"
    );
    assert!(
        k.werkzeuge()
            .iter()
            .all(|d| skills::werkzeug(&d.name).is_some_and(|w| w.klasse == Klasse::Lesen)),
        "kasten must contain 0 tools outside Klasse::Lesen"
    );
    let loesung = rufe(&mut k, "loesungsblatt_schreiben", json!({}));
    assert!(loesung.fehler && loesung.text == ZU, "{}", loesung.text);
    let tafel = rufe(
        &mut k,
        "zeige_tafel",
        json!({"titel": "Skizze", "inhalt": "$a = b$"}),
    );
    assert!(tafel.fehler && tafel.text == ZU, "{}", tafel.text);

    // A skill whose tools are all outside the profile is rejected cleanly.
    let entwurf = rufe(&mut k, "faehigkeit_holen", json!({"name": "entwurf"}));
    assert!(
        entwurf.fehler && entwurf.text.contains("Profil"),
        "{}",
        entwurf.text
    );
    assert!(!k.geholt().iter().any(|g| g == "entwurf"));

    // A show-only profile must also not gain Klasse::Stunde (which would unlock writing zeige_tafel).
    let nur_zeigen = lern_core::profil::Profil {
        name: "nur-zeigen",
        klassen: &[Klasse::Lesen, Klasse::Zeigen],
    };
    let mut kz = kasten(&w, FREI).mit_profil(&nur_zeigen);
    let ez = rufe(&mut kz, "faehigkeit_holen", json!({"name": "uebung"}));
    assert!(!ez.fehler, "{}", ez.text);
    assert!(kz.werkzeuge().iter().all(|d| {
        skills::werkzeug(&d.name)
            .is_some_and(|w| matches!(w.klasse, Klasse::Lesen | Klasse::Zeigen))
    }));
    let loesung_z = rufe(&mut kz, "loesungsblatt_schreiben", json!({}));
    assert!(
        loesung_z.fehler && loesung_z.text == ZU,
        "{}",
        loesung_z.text
    );
    let tafel_z = rufe(
        &mut kz,
        "zeige_tafel",
        json!({"titel": "Skizze", "inhalt": "$a = b$"}),
    );
    assert!(
        tafel_z.fehler && tafel_z.text.contains("Profil"),
        "{}",
        tafel_z.text
    );

    // Standard tutor profile still unlocks uebung write tools normally.
    let mut voll = kasten(&w, &["frei", "lernstunde"]).mit_profil(&lern_core::profil::TUTOR);
    let ev = rufe(&mut voll, "faehigkeit_holen", json!({"name": "uebung"}));
    assert!(!ev.fehler, "{}", ev.text);
    assert!(voll
        .werkzeuge()
        .iter()
        .any(|d| d.name == "loesungsblatt_schreiben"));
}

#[test]
fn app_hilfe_is_fetched_on_demand_on_the_board_and_searches_bundled_data() {
    let (_d, w) = beispiel();
    let lage = skills::fuer_lage(skills::Lage {
        ansicht: "tutor",
        uebung: false,
    });
    let mut k = kasten(&w, &lage);
    let vor = rufe(&mut k, "app_hilfe", json!({"bereich": "kuerzel"}));
    assert_eq!(vor.text, ZU);

    let geholt = rufe(&mut k, "faehigkeit_holen", json!({"name": "app-hilfe"}));
    assert!(!geholt.fehler, "{}", geholt.text);

    let kuerzel = rufe(
        &mut k,
        "app_hilfe",
        json!({"stichwort": "Alt+T", "bereich": "kuerzel"}),
    );
    assert!(!kuerzel.fehler, "{}", kuerzel.text);
    let kv = parse(&kuerzel.text);
    assert!(kv["treffer"].as_u64().unwrap() >= 1);
    assert!(kv["kuerzel"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["taste"] == "Alt+T"));

    let leer = rufe(
        &mut k,
        "app_hilfe",
        json!({"stichwort": "gibt_es_nicht_xyz", "bereich": "alle"}),
    );
    assert!(!leer.fehler, "{}", leer.text);
    assert_eq!(parse(&leer.text)["treffer"], 0);
}

/// PA6: a fetched skill stays for the rest of the chat. The chat keeps what a turn fetched, and
/// the next turn of the same place starts with its tools.
#[test]
fn a_fetched_skill_stays_for_the_next_turn() {
    use lern_core::gefuehrt::FreiChat;
    let (_d, w) = beispiel();
    let lage = skills::fuer_lage(skills::Lage {
        ansicht: "tutor",
        uebung: false,
    });
    let mut chat = FreiChat::default();
    let zug = |chat: &FreiChat| {
        TutorKasten::neu(
            w.vault().clone(),
            &skills::waehle(&skills::mit_geholten(&lage, chat.geholt())),
            jetzt(),
        )
        .unwrap()
    };
    let namen =
        |k: &TutorKasten| -> Vec<String> { k.werkzeuge().into_iter().map(|w| w.name).collect() };
    let mut erster = zug(&chat);
    assert!(!namen(&erster).contains(&"plan_vorschlagen".to_string()));
    let e = rufe(&mut erster, "faehigkeit_holen", json!({"name": "plan"}));
    assert!(!e.fehler, "{}", e.text);
    chat.merke_geholt(erster.geholt());
    chat.merke_geholt(erster.geholt());
    assert_eq!(chat.geholt(), ["plan".to_string()]);
    let zweiter = zug(&chat);
    assert!(namen(&zweiter).contains(&"plan_vorschlagen".to_string()));
    // A new chat starts without.
    assert!(!namen(&zug(&FreiChat::default())).contains(&"plan_vorschlagen".to_string()));
}

/// T6a: preparation and background builds run without the stage: `suche` returns PDF hits without
/// opening them on the stage, and `zeige_*` tools are neither offered nor accepted. A normal
/// conversation keeps QP1 and `zeige_pdf` unchanged.
#[test]
fn without_stage_search_does_not_open_pdf_and_stage_tools_are_refused() {
    let (_d, w) = beispiel();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("skript.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let seite = |seite, text: &str| lern_core::quelltext::SeitenText {
        seite,
        text: text.into(),
    };
    lern_core::pdftext::ablegen(
        w.vault(),
        "skript.pdf",
        &[
            seite(1, "Deckblatt"),
            seite(2, "Aufgabe 2: Zonenplatte bündelt Licht"),
        ],
    )
    .unwrap();

    let mut still = kasten(&w, FREI).ohne_buehne();
    let namen: Vec<String> = still.werkzeuge().into_iter().map(|w| w.name).collect();
    for gesperrt in [
        "zeige_pdf",
        "zeige_lektion",
        "zeige_applet",
        "zeige_link",
        "zeige_tafel",
        "karte_zeigen",
    ] {
        assert!(!namen.contains(&gesperrt.to_string()), "{gesperrt} offered");
    }

    let e = rufe(&mut still, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    assert_eq!(t["treffer"][0]["typ"], "pdf", "{t}");
    assert_eq!(t["treffer"][0]["quelle"], "skript.pdf", "{t}");
    assert_eq!(t["treffer"][0]["seite"], 2, "{t}");
    assert!(t.get("fundstelle").is_none(), "{t}");
    assert!(
        buehne::befehle_nach(w.vault(), None).unwrap().is_empty(),
        "silent search must not send a stage command"
    );

    let e = rufe(
        &mut still,
        "zeige_pdf",
        json!({"quelle": "skript.pdf", "seite": 2}),
    );
    assert!(e.fehler, "zeige_pdf must be refused without stage");
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());

    // Normal conversation keeps QP1 auto-open and `zeige_pdf`.
    let mut gespraech = kasten(&w, FREI);
    assert!(gespraech.werkzeuge().iter().any(|w| w.name == "zeige_pdf"));
    let e = rufe(&mut gespraech, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    assert_eq!(t["fundstelle"]["rechts_geoeffnet"], true, "{t}");
    assert_eq!(buehne::befehle_nach(w.vault(), None).unwrap().len(), 1);
    // #2770: a topic the script does not have stays a hit in the list and opens nothing.
    let e = rufe(
        &mut gespraech,
        "suche",
        json!({"text": "Supraleitung BCS Licht"}),
    );
    let t = parse(&e.text);
    let mut treffer = t["treffer"].as_array().unwrap().iter();
    assert!(treffer.any(|h| h["quelle"] == "skript.pdf"), "{t}");
    assert!(t.get("fundstelle").is_none(), "{t}");
    assert_eq!(buehne::befehle_nach(w.vault(), None).unwrap().len(), 1);
    let e = rufe(
        &mut gespraech,
        "zeige_pdf",
        json!({"quelle": "skript.pdf", "seite": 2}),
    );
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(buehne::befehle_nach(w.vault(), None).unwrap().len(), 2);
}

#[test]
fn zeile_angesagt_mcp_uncovers_mathematically_equivalent_answer_when_confirmed() {
    use lern_core::bretter::uebung::{self, blatt};
    let (_dir, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(drive.path().join("qm-blatt.pdf"), "%PDF").unwrap();
    let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    let blatt_id = lern_core::dateien::dateien(w.vault(), vid).unwrap()[0]
        .kennung
        .to_string();
    let wunsch: uebung::UebungWunsch = serde_json::from_value(json!({
        "blatt": blatt_id,
        "theorie_zuerst": false,
        "selbst": true
    }))
    .unwrap();
    let antwort = "Titel: QM Blatt 3\n\
        1. Aufgabe 1: Feldquantisierung\n   - a) Erwartungswert E^2\n\n\
        Aufgabe 1: Fock-Zustand.\n\
        ```loesung\n\
        {\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Erwartungswert\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$\\\\hat{E} = \\\\varepsilon_\\\\omega (a f + a^\\\\dagger f^*)$\", \"schicht\": \"ansatz\"},\
          {\"art\": \"ergebnis\", \"formel\": \"$\\\\langle n | \\\\hat{E}^2 | n \\\\rangle = \\\\varepsilon_\\\\omega^2 |f|^2 (2n+1)$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```\n";
    let p = uebung::plan_fuer(w.vault(), &wunsch, antwort).unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let b = uebung::beginne(w.vault(), &wunsch, &p, jetzt).unwrap();
    let brett = b.kopf.id.as_str();
    uebung::weiter(w.vault(), brett, jetzt).unwrap();
    uebung::weiter(w.vault(), brett, jetzt).unwrap();

    let bruecke = crate::schreiben::Wunsch {
        client: Some("test".into()),
        ..Default::default()
    };

    // Unconfirmed non-verbatim match before ansatz_bewerten gives actionable hint with Ansatz only (BF-T07).
    let ohne_vor_ansatz = w
        .zeile_angesagt(
            &json!({
                "brett": brett,
                "satz": "<n|E^2|n> = ε_ω^2 (2n+1)",
                "formel": "$<n|E^2|n> = ε_ω^2 (2n+1)$"
            }),
            &bruecke,
        )
        .unwrap();
    let hinweis_vor = parse(&ohne_vor_ansatz)["hinweis"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        hinweis_vor.contains("bestaetigt")
            && hinweis_vor.contains("Ansatz")
            && !hinweis_vor.contains("Ergebnis"),
        "{hinweis_vor}"
    );

    // Evaluate approach and uncover Ansatz; now the next covered layer is Ergebnis.
    uebung::ansatz_bewerten(
        w.vault(),
        brett,
        true,
        "Feldoperator in a und a† entwickeln",
        jetzt,
    )
    .unwrap();
    w.zeile_angesagt(
        &json!({
            "brett": brett,
            "satz": "E = ε_ω (a f + a† f*)",
            "formel": "$\\hat{E} = \\varepsilon_\\omega (a f + a^\\dagger f^*)$"
        }),
        &bruecke,
    )
    .unwrap();

    // Unconfirmed non-verbatim match on Ergebnis now lists the Ergebnis line ID.
    let ohne = w
        .zeile_angesagt(
            &json!({
                "brett": brett,
                "satz": "<n|E^2|n> = ε_ω^2 (2n+1)",
                "formel": "$<n|E^2|n> = ε_ω^2 (2n+1)$"
            }),
            &bruecke,
        )
        .unwrap();
    let ohne_json = parse(&ohne);
    let hinweis = ohne_json["hinweis"].as_str().unwrap();
    assert!(
        hinweis.contains("bestaetigt") && hinweis.contains("Ergebnis"),
        "{hinweis}"
    );

    // Confirmed call uncovers the matching lines cleanly.
    let mit = w
        .zeile_angesagt(
            &json!({
                "brett": brett,
                "satz": "<n|E^2|n> = ε_ω^2 (2n+1)",
                "formel": "$<n|E^2|n> = ε_ω^2 (2n+1)$",
                "bestaetigt": true
            }),
            &bruecke,
        )
        .unwrap();
    let mit_json = parse(&mit);
    let treffer_hinweis = mit_json["hinweis"].as_str().unwrap();
    assert!(treffer_hinweis.contains("Treffer"), "{treffer_hinweis}");

    let sheet = blatt::zum_brett(w.vault(), brett).unwrap().unwrap();
    assert!(sheet
        .abschnitte
        .iter()
        .flat_map(|a| &a.zeilen)
        .all(|z| !z.verdeckt));
}

/// #2453: on an active whiteboard without an explicit request to open a PDF, `zeige_pdf` and QP1
/// auto-open are blocked while other stage tools (`zeige_tafel`, `zeige_applet`) and silent PDF
/// reading (`datei_lesen`) keep working.
#[test]
fn without_pdf_stage_blocks_zeige_pdf_and_qp1_but_keeps_other_stage_tools_and_silent_reading() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(drive.path().join("skript.pdf"), "%PDF").unwrap();
    let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    let pdf_id = lern_core::dateien::dateien(w.vault(), vid).unwrap()[0]
        .kennung
        .to_string();
    lern_core::pdftext::ablegen(
        w.vault(),
        "skript.pdf",
        &[lern_core::quelltext::SeitenText {
            seite: 2,
            text: "Aufgabe 2: Zonenplatte bündelt Licht".into(),
        }],
    )
    .unwrap();

    let mut brett_kasten = kasten(&w, FREI).ohne_pdf_buehne();
    let namen: Vec<String> = brett_kasten
        .werkzeuge()
        .into_iter()
        .map(|t| t.name)
        .collect();
    assert!(!namen.contains(&"zeige_pdf".to_string()));
    assert!(namen.contains(&"zeige_tafel".to_string()));
    assert!(namen.contains(&"zeige_applet".to_string()));

    // Direct call to `zeige_pdf` is refused and writes no stage command.
    let e = rufe(
        &mut brett_kasten,
        "zeige_pdf",
        json!({"quelle": "skript.pdf", "seite": 2}),
    );
    assert!(e.fehler, "zeige_pdf must be refused on active whiteboard");
    assert!(
        e.text.contains("Whiteboard") && e.text.contains("datei_lesen"),
        "{}",
        e.text
    );
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());

    // Fetching another skill must not re-enable `zeige_pdf`.
    let _ = rufe(
        &mut brett_kasten,
        "faehigkeit_holen",
        json!({"name": "plan"}),
    );
    assert!(!brett_kasten
        .werkzeuge()
        .iter()
        .any(|t| t.name == "zeige_pdf"));

    // Search returns the PDF hit without QP1 auto-opening it on the stage.
    let e = rufe(&mut brett_kasten, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    assert_eq!(t["treffer"][0]["typ"], "pdf", "{t}");
    assert!(t.get("fundstelle").is_none(), "{t}");
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());

    // Silent reading via `datei_lesen` works and does not nudge the model to call `zeige_pdf`.
    let e = rufe(
        &mut brett_kasten,
        "datei_lesen",
        json!({"datei": pdf_id, "seite": 2}),
    );
    assert!(!e.fehler, "{}", e.text);
    let gelesen = parse(&e.text);
    assert_eq!(
        gelesen["text_seiten"][0]["text"],
        "Aufgabe 2: Zonenplatte bündelt Licht"
    );
    assert!(
        !gelesen["hinweis"]
            .as_str()
            .unwrap_or_default()
            .contains("zeige_pdf"),
        "{gelesen}"
    );
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());
}

#[test]
fn pdf_seiten_works_in_tutor_kasten_and_drops_zeige_pdf_hints_without_stage() {
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(
        drive.path().join("skript.pdf"),
        lern_core::testvault::pdf("Skript", 3),
    )
    .unwrap();
    let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), vid).unwrap();
    lern_core::pdftext::ablegen(
        w.vault(),
        "skript.pdf",
        &[
            lern_core::quelltext::SeitenText {
                seite: 1,
                text: "Definition 1.1: Feld".into(),
            },
            lern_core::quelltext::SeitenText {
                seite: 3,
                text: "   ".into(),
            },
        ],
    )
    .unwrap();

    // `pdf_seiten` is reachable on the board (`frei` + `lernstunde`), not only on the bridge.
    let lage_skills = skills::fuer_lage(skills::Lage {
        ansicht: "tutor",
        uebung: false,
    });
    let mut k = kasten(&w, &lage_skills);
    assert!(
        k.werkzeuge().iter().any(|t| t.name == "pdf_seiten"),
        "pdf_seiten missing from board tutor tools"
    );
    assert!(
        kasten(&w, FREI)
            .werkzeuge()
            .iter()
            .any(|t| t.name == "pdf_seiten"),
        "pdf_seiten missing from FREI tutor tools"
    );

    let ok = rufe(
        &mut k,
        "pdf_seiten",
        json!({"quelle": "skript.pdf", "von": 1, "bis": 2}),
    );
    assert!(!ok.fehler, "{}", ok.text);
    assert_eq!(
        parse(&ok.text)["text_seiten"][0]["text"],
        "Definition 1.1: Feld"
    );

    // Without PDF stage, neither text pages nor empty (scan) pages mention `zeige_pdf`.
    let mut ohne = kasten(&w, &lage_skills).ohne_pdf_buehne();
    let mit_text = rufe(
        &mut ohne,
        "pdf_seiten",
        json!({"quelle": "skript.pdf", "von": 1, "bis": 1}),
    );
    assert!(!mit_text.fehler, "{}", mit_text.text);
    let h_text = parse(&mit_text.text)["hinweis"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    assert!(!h_text.contains("zeige_pdf"), "{h_text}");
    assert!(h_text.contains("Nur still gelesen"), "{h_text}");
    assert!(!h_text.contains("Nur gelesen."), "{h_text}");

    let ohne_text = rufe(
        &mut ohne,
        "pdf_seiten",
        json!({"quelle": "skript.pdf", "von": 2, "bis": 3}),
    );
    assert!(!ohne_text.fehler, "{}", ohne_text.text);
    let j_leer = parse(&ohne_text.text);
    assert!(j_leer["text_seiten"].as_array().unwrap().is_empty());
    let h_leer = j_leer["hinweis"].as_str().unwrap_or_default();
    assert!(!h_leer.contains("zeige_pdf"), "{h_leer}");
    assert!(h_leer.contains("keine Textebene"), "{h_leer}");
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());
}

#[test]
fn boards_do_not_crowd_out_visible_hits_in_tutor_search() {
    let (d, w) = beispiel();
    for _ in 0..35 {
        let id = Id::new();
        schreibe(
            d.path(),
            &format!("bretter/{id}/brett.md"),
            &format!("---\nid: {id}\ntyp: brett\nschema: 1\ntitel: Interferenz\n---\n"),
        );
    }
    let langer_text = "Grundlagen der Wellenoptik und Überlagerung. ".repeat(20);
    let thema_id = Id::new().to_string();
    let lektion_id = Id::new().to_string();
    let notiz_id = Id::new().to_string();
    let geheim_id = Id::new().to_string();
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/themen/{thema_id}.md"),
        &format!(
            "---\nid: {thema_id}\ntyp: thema\nschema: 1\ntitel: Interferenz\nfach: {FACH}\n---\n{langer_text}\n"
        ),
    );
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/lektionen/{lektion_id}.md"),
        &format!(
            "---\nid: {lektion_id}\ntyp: lektion\nschema: 1\ntitel: Beugung\nfach: {FACH}\n---\nInterferenz am Doppelspalt. {langer_text}\n"
        ),
    );
    schreibe(
        d.path(),
        &format!("notizen/{notiz_id}.md"),
        &format!(
            "---\nid: {notiz_id}\ntyp: notiz\nschema: 1\ntitel: Interferenz\n---\n{langer_text}\n"
        ),
    );
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/{geheim_id}-klausur.md"),
        &format!(
            "---\nid: {geheim_id}\ntyp: pruefung\nschema: 1\ntitel: Interferenz-Klausur\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n---\nGeheime Aufgabe Interferenz.\n"
        ),
    );

    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "suche", json!({"text": "Interferenz"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    let treffer = t["treffer"].as_array().unwrap();
    let ids: Vec<&str> = treffer.iter().filter_map(|h| h["id"].as_str()).collect();
    assert!(ids.contains(&thema_id.as_str()), "{t}");
    assert!(ids.contains(&lektion_id.as_str()), "{t}");
    assert!(ids.contains(&notiz_id.as_str()), "{t}");
    assert!(
        treffer.iter().all(|h| h["typ"] != "brett"),
        "boards must stay hidden from tutor: {t}"
    );
    assert!(!e.text.contains(&geheim_id), "withheld exam leaked: {t}");
    let lektion_hit = treffer.iter().find(|h| h["id"] == lektion_id).unwrap();
    assert!(
        lektion_hit.get("ausschnitt").is_none(),
        "lesson snippet must stay hidden: {lektion_hit}"
    );
}

/// WBB3: beside an open file the answer is small, the file stays, and nothing starts unasked; the
/// limit counts over the calls of one answer, as the role of the subscription makes them.
#[test]
fn beside_an_open_file_the_answer_stays_small_and_the_file_open() {
    use lern_core::bretter::{self, begleit::Begleit};
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let ordner = tempfile::tempdir().unwrap();
    for name in ["skript.pdf", "anderes.pdf"] {
        std::fs::write(ordner.path().join(name), "x").unwrap();
    }
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    lern_core::pdftext::ablegen(
        w.vault(),
        "anderes.pdf",
        &[lern_core::quelltext::SeitenText {
            seite: 1,
            text: "Zonenplatte bündelt Licht".into(),
        }],
    )
    .unwrap();
    let brett = bretter::begleit::begleit_brett_fuer_datei(w.vault(), "skript.pdf", jetzt())
        .unwrap()
        .id;
    let bereich = json!({"x": 0.1, "y": 0.2, "b": 0.5, "h": 0.1});
    let begleit = Begleit {
        datei: "skript.pdf".into(),
        seite: Some(4),
        bereich: serde_json::from_value(bereich.clone()).unwrap(),
        ..Begleit::default()
    };
    let mut k = kasten(&w, FREI).mit_begleit(Some(begleit));

    let e = rufe(&mut k, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    assert!(parse(&e.text).get("fundstelle").is_none(), "{}", e.text);
    assert!(
        rufe(
            &mut k,
            "zeige_pdf",
            json!({"quelle": "anderes.pdf", "seite": 1})
        )
        .fehler
    );
    assert!(buehne::befehle_nach(w.vault(), None).unwrap().is_empty());
    let e = rufe(
        &mut k,
        "zeige_pdf",
        json!({"quelle": "skript.pdf", "seite": 4, "markiere": {"bereich": bereich}}),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(&mut k, "lektion_starten", json!({"was": "alles"}));
    assert!(e.fehler, "{}", e.text);

    let formel = json!({"art": "formel", "formel": "$a$", "marke": "auswendig",
        "herkunft": {"pdf": "skript.pdf", "seite": 4}});
    let lege = |n: usize| json!({"brett": brett, "elemente": vec![formel.clone(); n]});
    assert!(rufe(&mut k, "brett_lege", lege(4)).fehler);
    let e = rufe(&mut k, "brett_lege", lege(1));
    assert!(!e.fehler, "{}", e.text);
    let st = bretter::lesen(w.vault(), &brett).unwrap();
    assert_eq!(
        st.elemente[0].element["herkunft"]["bereich"], bereich,
        "the dot leads back to the exact place"
    );
    // The next call of the same answer, in a kasten of its own.
    let mut k = kasten(&w, FREI).mit_runde(k.runde().clone());
    let e = rufe(&mut k, "brett_lege", lege(3));
    assert!(e.fehler && e.text.contains("höchstens 3"), "{}", e.text);
}

/// WBB3: a tile built or fetched counts like one laid, whichever tools one answer mixes.
#[test]
fn beside_an_open_file_built_and_fetched_tiles_count_too() {
    use lern_core::bretter::{self, begleit::Begleit};
    let (_d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("skript.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();
    let brett = bretter::begleit::begleit_brett_fuer_datei(w.vault(), "skript.pdf", jetzt())
        .unwrap()
        .id;
    let alt = bretter::anlegen(w.vault(), "Alt", None, None, None)
        .unwrap()
        .id;
    let begleit = Begleit {
        datei: "skript.pdf".into(),
        ..Begleit::default()
    };
    // Two old tiles on another board: a small one and one as wide as a lesson's.
    let mut frei = kasten(&w, FREI);
    let e = rufe(
        &mut frei,
        "brett_lege",
        json!({"brett": alt, "elemente": [{"art": "text", "text": "klein", "b": 40},
            {"art": "text", "text": "breit", "b": 90}]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let ids: Vec<String> = bretter::lesen(w.vault(), &alt)
        .unwrap()
        .elemente
        .iter()
        .map(|l| l.element["id"].as_str().unwrap().to_string())
        .collect();

    let mut k = kasten(&w, FREI).mit_begleit(Some(begleit));
    let baue = |b: u32| {
        json!({"brett": brett, "titel": "Skizze", "b": b, "h": 40,
            "html": "<p>Der Fluss durch die Fläche</p>"})
    };
    let hole =
        |i: usize| json!({"brett": brett, "von_brett": alt, "kachel": ids[i], "runde": true});
    let e = rufe(&mut k, "kachel_bauen", baue(120));
    assert!(e.fehler && e.text.contains("kompakte"), "{}", e.text);
    let e = rufe(&mut k, "kachel_hole", hole(1));
    assert!(e.fehler && e.text.contains("kompakte"), "{}", e.text);
    let e = rufe(&mut k, "kachel_bauen", baue(50));
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(
        &mut k,
        "brett_lege",
        json!({"brett": brett, "elemente": [{"art": "text", "text": "eins"}]}),
    );
    assert!(!e.fehler, "{}", e.text);
    let e = rufe(&mut k, "kachel_hole", hole(0));
    assert!(!e.fehler, "{}", e.text);
    assert_eq!(k.runde().kacheln, 3);
    for (name, e) in [
        ("kachel_bauen", baue(50)),
        ("kachel_hole", hole(0)),
        (
            "brett_lege",
            json!({"brett": brett, "elemente": [{"art": "text", "text": "vier"}]}),
        ),
    ] {
        let e = rufe(&mut k, name, e);
        assert!(e.fehler && e.text.contains("höchstens 3"), "{}", e.text);
    }
    assert_eq!(bretter::lesen(w.vault(), &brett).unwrap().elemente.len(), 3);
}

/// #2712: a question in one subject opened the PDF of another one. Its hit comes last and marked,
/// is not opened by itself, and `zeige_pdf` refuses it until his words name the subject.
#[test]
fn a_pdf_of_another_subject_is_never_opened_unasked() {
    use lern_core::bretter::{fachgrenze::Fachgrenze, whiteboards};
    use lern_core::dateien::{self, Schalter};
    let (_d, w) = beispiel();
    let v = w.vault();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    let (optik, ex3) = (
        "19-Klassische und Quantenoptik",
        "05-Experimentalphysik III",
    );
    let vid = dateien::einrichten(v, drive.path()).unwrap().id;
    for (fach, datei) in [(optik, "Skript.pdf"), (ex3, "Felder.pdf")] {
        std::fs::create_dir(drive.path().join(fach)).unwrap();
        std::fs::write(drive.path().join(fach).join(datei), "%PDF").unwrap();
        dateien::schalter_setzen(v, vid, fach, Schalter::Cortex, true).unwrap();
    }
    dateien::einlesen(v, vid).unwrap();
    let text = |quelle: &str, text: &str| {
        let s = lern_core::quelltext::SeitenText {
            seite: 7,
            text: text.into(),
        };
        lern_core::pdftext::ablegen(v, quelle, &[s]).unwrap();
    };
    let (fremd, eigen) = (format!("{ex3}/Felder.pdf"), format!("{optik}/Skript.pdf"));
    text(&fremd, "Feldoperator Feldoperator Feldoperator");
    let brett = whiteboards::anlegen(v, optik, jetzt()).unwrap();
    let zug = |frage: &str| {
        kasten(&w, FREI)
            .mit_grenze(Fachgrenze::neu(v, Some(&brett.id), None))
            .mit_auftrag(frage)
    };
    let suche = |k: &mut TutorKasten| {
        let e = rufe(k, "suche", json!({"text": "Feldoperator"}));
        assert!(!e.fehler, "{}", e.text);
        parse(&e.text)
    };
    let zeige = json!({"quelle": fremd, "seite": 7});

    // #2757: nor from a copy of the subject's folder deeper down.
    let kopie = format!("Archiv/{ex3}/Kopie.pdf");
    std::fs::create_dir_all(drive.path().join("Archiv").join(ex3)).unwrap();
    std::fs::write(drive.path().join(&kopie), "%PDF").unwrap();
    text(&kopie, "Kopierwort");
    let mut k = zug("Was ist das Kopierwort?");
    let t = parse(&rufe(&mut k, "suche", json!({"text": "Kopierwort"})).text);
    assert_eq!(t["treffer"][0]["fremdes_fach"], ex3, "{t}");
    assert!(t.get("fundstelle").is_none(), "{t}");
    let e = rufe(&mut k, "zeige_pdf", json!({"quelle": kopie}));
    assert!(e.fehler && e.text.contains(ex3), "{}", e.text);

    // Only the other subject has it: named, not opened.
    let mut k = zug("Was ist der Feldoperator?");
    let t = suche(&mut k);
    assert_eq!(t["treffer"][0]["fremdes_fach"], ex3, "{t}");
    assert!(t.get("fundstelle").is_none(), "{t}");
    let e = rufe(&mut k, "zeige_pdf", zeige.clone());
    assert!(e.fehler && e.text.contains(optik), "{}", e.text);
    // Nor by the ID of a source that names the file.
    let id = lern_core::Id::new();
    std::fs::create_dir_all(v.path("quellen")).unwrap();
    std::fs::write(
        v.path(&format!("quellen/{id}-felder.md")),
        format!("---\nid: {id}\ntyp: quelle\nschema: 1\ntitel: Felder\ndatei: {fremd}\n---\n"),
    )
    .unwrap();
    let e = rufe(&mut k, "zeige_pdf", json!({"quelle": id.to_string()}));
    assert!(e.fehler && e.text.contains(ex3), "{}", e.text);
    assert!(buehne::befehle_nach(v, None).unwrap().is_empty());

    // The active subject has it too: that one opens, whatever the search ranks.
    text(
        &eigen,
        "Seite mit vielen Worten und einem Feldoperator darin",
    );
    let t = suche(&mut k);
    assert_eq!(t["fundstelle"]["quelle"], eigen, "{t}");
    let letzter = t["treffer"].as_array().unwrap().last().unwrap();
    assert_eq!(letzter["quelle"], fremd, "{t}");

    // VB-04: preparing and in Dateien it is not read either; on a board reading stays free.
    let felder = dateien::dateien(v, vid).unwrap();
    let felder = felder.into_iter().find(|d| d.pfad == fremd).unwrap();
    let lese = [
        ("datei_lesen", json!({"datei": felder.kennung, "seite": 7})),
        ("pdf_seiten", json!({"quelle": fremd, "von": 7, "bis": 7})),
    ];
    let streng = |frage: &str| {
        let g = Fachgrenze::neu(v, Some(&brett.id), None);
        let g = Fachgrenze { streng: true, ..g };
        kasten(&w, FREI).mit_grenze(g).mit_auftrag(frage)
    };
    for (name, e) in lese {
        let r = rufe(&mut streng("Was ist das?"), name, e.clone());
        assert!(r.fehler && r.text.contains(ex3), "{name}: {}", r.text);
        for mut k in [zug("Was ist das?"), streng("Lies Experimentalphysik III")] {
            let r = rufe(&mut k, name, e.clone());
            assert!(!r.text.contains("gehört zu"), "{name}: {}", r.text);
        }
    }

    // He names the other subject himself.
    let mut k = zug("Zeig mir den Feldoperator aus Experimentalphysik III");
    let e = rufe(&mut k, "zeige_pdf", zeige);
    assert!(!e.fehler, "{}", e.text);
}

#[test]
fn suche_fundstelle_skips_stale_or_deleted_pdf_and_uses_fresh_text() {
    let (_d, w) = beispiel();
    let ordner = tempfile::tempdir().unwrap();
    let pdf_pfad = ordner.path().join("Optik/Skript.pdf");
    std::fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
    std::fs::write(&pdf_pfad, "%PDF-1.4 alt").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), ordner.path()).unwrap();

    let seite = |seite, text: &str| lern_core::quelltext::SeitenText {
        seite,
        text: text.into(),
    };
    lern_core::pdftext::ablegen(
        w.vault(),
        "Optik/Skript.pdf",
        &[
            seite(1, "Deckblatt"),
            seite(2, "Zonenplatte Fokus und Beugung"),
        ],
    )
    .unwrap();

    // Fresh cache: fundstelle points to page 2.
    let mut k = kasten(&w, FREI);
    let e = rufe(&mut k, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    assert_eq!(t["fundstelle"]["quelle"], "Optik/Skript.pdf", "{t}");
    assert_eq!(t["fundstelle"]["seite"], 2, "{t}");

    // Replaced PDF on disk without updated cache -> stale cache must not produce a fundstelle.
    std::fs::write(
        &pdf_pfad,
        "%PDF-1.4 neue groessere fassung mit verschobenen seiten",
    )
    .unwrap();
    let e = rufe(&mut k, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    assert!(
        t.get("fundstelle").is_none(),
        "stale PDF cache must not produce fundstelle: {t}"
    );

    // Re-cached PDF -> fundstelle uses the fresh page number.
    lern_core::pdftext::ablegen(
        w.vault(),
        "Optik/Skript.pdf",
        &[
            seite(1, "Deckblatt"),
            seite(2, "Einleitung"),
            seite(5, "Zonenplatte Fokus und Beugung"),
        ],
    )
    .unwrap();
    let e = rufe(&mut k, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    assert_eq!(t["fundstelle"]["quelle"], "Optik/Skript.pdf", "{t}");
    assert_eq!(t["fundstelle"]["seite"], 5, "{t}");

    // Deleted PDF -> no broken fundstelle even while the old cache file is still on disk.
    std::fs::remove_file(&pdf_pfad).unwrap();
    let e = rufe(&mut k, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    assert!(
        t.get("fundstelle").is_none(),
        "deleted PDF must not produce fundstelle: {t}"
    );
}

#[test]
fn active_written_mock_exam_mutes_tutor_tools_fail_closed_until_hand_in() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    pruefungen_anlegen(d.path());

    // Prepare a real PDF (for `pdf_seiten`) and a real Datei-Vault file (for `datei_lesen`).
    let pdf_ordner = tempfile::tempdir().unwrap();
    let pdf_pfad = pdf_ordner.path().join("Optik/Skript.pdf");
    std::fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
    std::fs::write(&pdf_pfad, "%PDF-1.4 test").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), pdf_ordner.path()).unwrap();
    lern_core::pdftext::ablegen(
        w.vault(),
        "Optik/Skript.pdf",
        &[
            lern_core::quelltext::SeitenText {
                seite: 1,
                text: "Federpendel und harmonischer Oszillator".into(),
            },
            lern_core::quelltext::SeitenText {
                seite: 12,
                text: "Gaußsches Gesetz für eine Punktladung".into(),
            },
        ],
    )
    .unwrap();

    let drive = tempfile::tempdir().unwrap();
    schreibe(drive.path(), "T3/Notiz.md", "Mechanik-Notiz");
    let dv = lern_core::dateien::einrichten(w.vault(), drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(w.vault(), dv).unwrap();
    let kennung = lern_core::dateien::dateien(w.vault(), dv).unwrap()[0]
        .kennung
        .to_string();

    let pruefung = uebersicht::finde_pruefung(w.vault(), OFFEN.parse().unwrap())
        .unwrap()
        .unwrap()
        .pruefung;
    let probe = lern_core::probepruefung::starte(w.vault(), &pruefung, Some(90)).unwrap();

    let mut k = kasten(&w, FREI);
    let aufrufe = [
        ("suche", json!({"text": "Federpendel"})),
        (
            "pdf_seiten",
            json!({"quelle": "Optik/Skript.pdf", "von": 1, "bis": 1}),
        ),
        ("datei_lesen", json!({"datei": kennung})),
        (
            "zeige_tafel",
            json!({"titel": "Tafel", "inhalt": "Herleitung"}),
        ),
        (
            "brett_block",
            block("$\\frac{Q}{\\varepsilon_0}$", "Wir starten bei Gauß."),
        ),
    ];

    for (name, eingabe) in &aufrufe {
        let e = rufe(&mut k, name, eingabe.clone());
        assert!(e.fehler, "{name} must be muted during active mock exam");
        assert!(
            e.text.contains("Prüfungsmodus"),
            "{name} returned unexpected error: {}",
            e.text
        );
    }

    // Still muted while paused.
    lern_core::probepruefung::pausiere(w.vault(), probe).unwrap();
    let pausiert = rufe(&mut k, "suche", json!({"text": "Federpendel"}));
    assert!(pausiert.fehler && pausiert.text.contains("Prüfungsmodus"));

    // Hand-in lifts the lock and all tools work again.
    lern_core::probepruefung::gib_ab(w.vault(), probe).unwrap();
    for (name, eingabe) in &aufrufe {
        let e = rufe(&mut k, name, eingabe.clone());
        assert!(!e.fehler, "{name} should work after hand-in: {}", e.text);
    }
}

#[test]
fn corrupt_sitzungen_blocks_tutor_kasten_fail_closed() {
    let (d, w) = beispiel();
    schreibe(d.path(), "sitzungen", "kaputt");
    let mut k = kasten(&w, FREI);
    for (name, eingabe) in [
        ("tutor_anleitung", json!({})),
        ("suche", json!({"text": "Federpendel"})),
        (
            "pdf_seiten",
            json!({"quelle": "Optik/Skript.pdf", "von": 1, "bis": 1}),
        ),
        ("datei_lesen", json!({"datei": "x"})),
        (
            "zeige_tafel",
            json!({"titel": "Tafel", "inhalt": "Herleitung"}),
        ),
        (
            "brett_block",
            json!({"schritt": 1, "satz": "S1", "elemente": []}),
        ),
    ] {
        let e = rufe(&mut k, name, eingabe);
        assert!(e.fehler, "{name} must fail closed on corrupt sitzungen");
        assert!(
            e.text.contains("Prüfungsstatus"),
            "{name} returned unexpected error: {}",
            e.text
        );
    }
}

/// BF-T21 (Karte 3326): `TutorKasten::suche` must forward `hinweis` alongside `seite: null`
/// on weak PDF hits so the in-app tutor receives the same verification hint as the MCP bridge.
#[test]
fn bf_t21_tutor_suche_forwards_weak_pdf_hit_hinweis() {
    let (_d, w) = beispiel();
    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(drive.path().join("Mechanik")).unwrap();
    std::fs::write(drive.path().join("Mechanik/Skript.pdf"), "pdf").unwrap();
    lern_core::pdf::ordner_hinzufuegen(w.vault(), drive.path()).unwrap();
    let seiten: Vec<lern_core::quelltext::SeitenText> = (1..=5)
        .map(|seite| lern_core::quelltext::SeitenText {
            seite,
            text: format!("Klassische Mechanik Seite {seite}: Kraft, Masse und Energie."),
        })
        .collect();
    lern_core::pdftext::ablegen(w.vault(), "Mechanik/Skript.pdf", &seiten).unwrap();

    let mut k = kasten(&w, FREI);
    let e = rufe(
        &mut k,
        "suche",
        json!({"text": "Loop-Quantengravitation Energie"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let antwort = parse(&e.text);
    let hit = antwort["treffer"]
        .as_array()
        .unwrap()
        .iter()
        .find(|h| h["quelle"] == "Mechanik/Skript.pdf")
        .unwrap_or_else(|| panic!("expected weak PDF hit in {antwort}"));
    assert!(hit["seite"].is_null(), "expected null seite: {hit}");
    let hinweis = hit["hinweis"].as_str().unwrap_or_default();
    assert!(
        hinweis.contains("schwacher Worttreffer") && hinweis.contains("pdf_seiten"),
        "expected forwarded weak-hit hinweis, got: {hit}"
    );
}

/// IDX-02 (Karte 3347): warm-path `TutorKasten::suche` runs `< 5 ms` with 0 `pdf::bestand()` walks
/// and 0 `.jsonl` full parses, returns compact `ausschnitt` (<= 300 chars) + `seite` for scripts
/// and lecture PDFs, keeps exam/exercise/solution PDFs strictly snippet-free, and 100% blocks
/// `unberuehrt`, `aufgespart`, and `lesen: false`.
#[test]
fn idx_02_warm_path_tutor_suche_fast_script_snippets_and_strict_blocks() {
    use lern_core::bretter::{fachgrenze::Fachgrenze, whiteboards};
    use lern_core::dateien::{self, Schalter};
    use lern_core::index::Index;
    use std::time::Instant;

    let (d, w_base) = beispiel();
    let v = w_base.vault();
    v.set_device("pc").unwrap();

    let drive = tempfile::tempdir().unwrap();
    for dir in ["19-Optik", "Privat"] {
        std::fs::create_dir_all(drive.path().join(dir)).unwrap();
    }
    for q in [
        "19-Optik/Skript.pdf",
        "19-Optik/Vorlesung_03.pdf",
        "19-Optik/Uebungsblatt_02.pdf",
        "19-Optik/Klausur_Offen.pdf",
        "19-Optik/Loesung_02.pdf",
        "19-Optik/Klausur_Geheim.pdf",
        "19-Optik/Aufgespart_Probe.pdf",
        "Privat/Geheim_Skript.pdf",
    ] {
        std::fs::write(drive.path().join(q), "%PDF-1.4").unwrap();
    }
    let dv = dateien::einrichten(v, drive.path()).unwrap().id;
    dateien::schalter_setzen(v, dv, "19-Optik", Schalter::Cortex, true).unwrap();
    dateien::einlesen(v, dv).unwrap();

    let lang = format!(
        "Fresnelsche Zonenplatte fokussiert monochromatisches Licht durch konstruktive Interferenz. {}",
        "Wellenoptik Herleitung der Brennweite mit Zonenradien. ".repeat(10)
    );
    assert!(lang.chars().count() > 350);

    let seite = |nr, text: String| lern_core::quelltext::SeitenText { seite: nr, text };
    lern_core::pdftext::ablegen(
        v,
        "19-Optik/Skript.pdf",
        &[seite(1, "Inhalt".into()), seite(7, lang)],
    )
    .unwrap();
    for (q, nr, text) in [
        (
            "19-Optik/Vorlesung_03.pdf",
            3,
            "Vorlesung ueber Zonenplatte und Beugungsgitter",
        ),
        (
            "19-Optik/Uebungsblatt_02.pdf",
            1,
            "Aufgabe 1 Zonenplatte Musterloesung geheim",
        ),
        (
            "19-Optik/Klausur_Offen.pdf",
            1,
            "Altklausur Aufgabe Zonenplatte Mustertext",
        ),
        (
            "19-Optik/Loesung_02.pdf",
            1,
            "Offizielle Loesung Zonenplatte Schritt eins",
        ),
        (
            "19-Optik/Klausur_Geheim.pdf",
            1,
            "Unberuehrte Pruefung Zonenplatte geheim",
        ),
        (
            "19-Optik/Aufgespart_Probe.pdf",
            1,
            "Aufgesparte Pruefung Zonenplatte geheim",
        ),
        (
            "Privat/Geheim_Skript.pdf",
            1,
            "Privates Skript Zonenplatte vertraulich",
        ),
    ] {
        lern_core::pdftext::ablegen(v, q, &[seite(nr, text.into())]).unwrap();
    }

    // Build v7 index before activating blocks so tests verify live filtering in warm-path.
    let mut idx = Index::open(v).unwrap();
    idx.refresh().unwrap();

    let alle = dateien::dateien(v, dv).unwrap();
    let id_von = |p: &str| alle.iter().find(|f| f.pfad == p).unwrap().kennung;
    lern_core::cortex::einrichten(
        v,
        dv,
        "19-Optik",
        lern_core::cortex::Angaben {
            aufgespart: vec![id_von("19-Optik/Aufgespart_Probe.pdf")],
            loesung_zu: BTreeMap::from([(
                id_von("19-Optik/Loesung_02.pdf"),
                id_von("19-Optik/Uebungsblatt_02.pdf"),
            )]),
            ..Default::default()
        },
    )
    .unwrap();
    // `loesung_zu` is written AFTER `idx.refresh()` — no `cortex_cache` refresh is needed because
    // `PdfAusschnittRegel` reads `cortexe/*.md` directly as the live source of truth.
    // Mark `Klausur_Geheim.pdf` untouched and `Privat` `lesen: false` AFTER index refresh.
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/01M61H2E0000000000000000P7-geheim.md"),
        &format!(
            "---\nid: 01M61H2E0000000000000000P7\ntyp: pruefung\nschema: 1\ntitel: Geheim\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: Klausur_Geheim.pdf\nteilaufgaben: []\n---\n"
        ),
    );
    dateien::schalter_setzen(v, dv, "Privat", Schalter::Lesen, false).unwrap();

    // Corrupt lines 2..end of `19-Optik/Skript.pdf`'s `.jsonl` (keep header line 1 intact)
    // and add 200 extra PDFs on disk to catch any `.jsonl` full-parse or `pdf::bestand()` walk.
    let skript_jsonl = v
        .root()
        .join(lern_core::pdftext::index_pfad("19-Optik/Skript.pdf"));
    let kopf = std::fs::read_to_string(&skript_jsonl)
        .unwrap()
        .lines()
        .next()
        .unwrap()
        .to_string();
    let muell = "{nicht-json}\n".repeat(4000);
    std::fs::write(&skript_jsonl, format!("{kopf}\n{muell}")).unwrap();
    let viel = drive.path().join("19-Optik/Alt");
    std::fs::create_dir_all(&viel).unwrap();
    for i in 0..200 {
        std::fs::write(viel.join(format!("extra-{i:03}.pdf")), "%PDF").unwrap();
    }

    let brett = whiteboards::anlegen(v, "19-Optik", jetzt()).unwrap();
    let shared_idx = std::sync::Arc::new(std::sync::Mutex::new(idx));
    let w_warm = Werkzeuge::new(v.clone()).mit_geteiltem_index(std::sync::Arc::clone(&shared_idx));
    let mut k = TutorKasten::mit_werkzeugen(w_warm, &skills::waehle(FREI), jetzt())
        .unwrap()
        .mit_grenze(Fachgrenze::neu(v, Some(&brett.id), None))
        .mit_auftrag("Erklaer mir die Zonenplatte");

    // Warm up lazy `Lage` once, then measure warm-path `TutorKasten::suche`.
    let e = rufe(&mut k, "suche", json!({"text": "Zonenplatte"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    let treffer = t["treffer"].as_array().unwrap();

    let finde = |quelle: &str| {
        treffer
            .iter()
            .find(|h| h["quelle"] == quelle)
            .unwrap_or_else(|| panic!("expected hit {quelle} in {t}"))
    };

    // Scripts & lecture PDFs carry `seite` and a compact `ausschnitt` (<= 300 chars).
    for (q, soll_seite) in [("19-Optik/Skript.pdf", 7), ("19-Optik/Vorlesung_03.pdf", 3)] {
        let hit = finde(q);
        assert_eq!(hit["seite"], soll_seite, "{hit}");
        let ausschnitt = hit["ausschnitt"]
            .as_str()
            .unwrap_or_else(|| panic!("expected ausschnitt for {q}: {hit}"));
        assert!(!ausschnitt.trim().is_empty(), "{hit}");
        assert!(
            ausschnitt.chars().count() <= 300,
            "ausschnitt exceeded 300 chars ({}): {ausschnitt}",
            ausschnitt.chars().count()
        );
        assert!(ausschnitt.to_lowercase().contains("zonenplatte"), "{hit}");
    }

    // Exercise sheets, open exams, and solution PDFs stay strictly snippet-free.
    for q in [
        "19-Optik/Uebungsblatt_02.pdf",
        "19-Optik/Klausur_Offen.pdf",
        "19-Optik/Loesung_02.pdf",
    ] {
        let hit = finde(q);
        assert!(
            hit.get("ausschnitt").is_none(),
            "exam/sheet/solution {q} must stay snippet-free: {hit}"
        );
    }

    // Withheld (`unberuehrt`), Cortex `aufgespart`, and `lesen: false` stay 100% blocked.
    for blockiert in [
        "Klausur_Geheim.pdf",
        "Aufgespart_Probe.pdf",
        "Geheim_Skript.pdf",
    ] {
        assert!(
            !e.text.contains(blockiert),
            "blocked PDF {blockiert} leaked: {}",
            e.text
        );
    }

    // `fundstelle` uses the v7 page and header stamp without full `.jsonl` parse.
    assert_eq!(t["fundstelle"]["quelle"], "19-Optik/Skript.pdf", "{t}");
    assert_eq!(t["fundstelle"]["seite"], 7, "{t}");

    // Warm-path `TutorKasten::suche` latency (pure search without stage/trail fsync) must stay < 5 ms.
    let k_still = TutorKasten::mit_werkzeugen(
        Werkzeuge::new(v.clone()).mit_geteiltem_index(std::sync::Arc::clone(&shared_idx)),
        &skills::waehle(FREI),
        jetzt(),
    )
    .unwrap()
    .ohne_buehne()
    .mit_grenze(Fachgrenze::neu(v, Some(&brett.id), None))
    .mit_auftrag("Erklaer mir die Zonenplatte");
    // Warm up lazy `Lage` once, then measure warm-path `TutorKasten::suche`.
    let _ = k_still.suche(&json!({"text": "Zonenplatte"})).unwrap();
    // Latency target: `< 5 ms` in Release (`< 100 ms` in unoptimized Debug builds under parallel CI load).
    let budget = std::time::Duration::from_millis(if cfg!(debug_assertions) { 100 } else { 5 });
    let elapsed = (0..5)
        .map(|_| {
            let start = Instant::now();
            let res = k_still.suche(&json!({"text": "Zonenplatte"})).unwrap();
            assert!(res.contains("19-Optik/Skript.pdf"), "{res}");
            start.elapsed()
        })
        .min()
        .unwrap();
    assert!(
        elapsed < budget,
        "warm-path TutorKasten::suche took {elapsed:?}, expected < {budget:?}"
    );
}

/// Regression tests for Befund 1 & 3 in `TutorKasten::suche`:
/// - `loesung_zu` on an innocuously named PDF (`Vorlesung_02_TeilB.pdf`) blocks snippets live
///   from `cortexe/*.md` without refreshing `cortex_cache`;
/// - unreadable `cortexe/` fails closed (no PDF snippets exposed);
/// - multi-word hits > 24 tokens apart on page 14 still confirm `seite: 14` and open `fundstelle`.
#[test]
fn idx_02_tutor_suche_loesung_zu_live_fail_closed_and_far_multi_word_fundstelle() {
    use lern_core::bretter::{fachgrenze::Fachgrenze, whiteboards};
    use lern_core::dateien::{self, Schalter};
    use lern_core::index::Index;

    let (_d, w_base) = beispiel();
    let v = w_base.vault();
    v.set_device("pc").unwrap();

    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(drive.path().join("19-Optik")).unwrap();
    for q in [
        "19-Optik/Skript.pdf",
        "19-Optik/Vorlesung_02_TeilB.pdf",
        "19-Optik/Uebung_02.pdf",
    ] {
        std::fs::write(drive.path().join(q), "%PDF-1.4").unwrap();
    }
    let dv = dateien::einrichten(v, drive.path()).unwrap().id;
    dateien::schalter_setzen(v, dv, "19-Optik", Schalter::Cortex, true).unwrap();
    dateien::einlesen(v, dv).unwrap();

    let abstand =
        "allgemeiner fuelltext ueber strahlenoptik und grenzflaechen im dielektrikum ".repeat(12);
    let seite_14 = format!(
        "Am Brewsterwinkel wird parallel polarisiertes Licht vollstaendig transmittiert. {abstand} Die resultierende Polarisation steht senkrecht zur Einfallsebene."
    );
    let seite = |nr, text: String| lern_core::quelltext::SeitenText { seite: nr, text };
    lern_core::pdftext::ablegen(
        v,
        "19-Optik/Skript.pdf",
        &[seite(1, "Inhalt".into()), seite(14, seite_14)],
    )
    .unwrap();
    lern_core::pdftext::ablegen(
        v,
        "19-Optik/Vorlesung_02_TeilB.pdf",
        &[seite(
            2,
            "Geheimer Loesungsweg zum Brewsterwinkel und Polarisation Schritt eins".into(),
        )],
    )
    .unwrap();

    // Build index BEFORE setting `loesung_zu`, and NEVER refresh `cortex_cache` afterwards.
    let mut idx = Index::open(v).unwrap();
    idx.refresh().unwrap();

    let alle = dateien::dateien(v, dv).unwrap();
    let id_von = |p: &str| alle.iter().find(|f| f.pfad == p).unwrap().kennung;
    lern_core::cortex::einrichten(
        v,
        dv,
        "19-Optik",
        lern_core::cortex::Angaben {
            loesung_zu: BTreeMap::from([(
                id_von("19-Optik/Vorlesung_02_TeilB.pdf"),
                id_von("19-Optik/Uebung_02.pdf"),
            )]),
            ..Default::default()
        },
    )
    .unwrap();

    // Corrupt lines 2..end of `Skript.pdf`'s `.jsonl` while keeping line 1 header intact.
    let skript_jsonl = v
        .root()
        .join(lern_core::pdftext::index_pfad("19-Optik/Skript.pdf"));
    let kopf = std::fs::read_to_string(&skript_jsonl)
        .unwrap()
        .lines()
        .next()
        .unwrap()
        .to_string();
    std::fs::write(&skript_jsonl, format!("{kopf}\n{{kaputt\n")).unwrap();

    let brett = whiteboards::anlegen(v, "19-Optik", jetzt()).unwrap();
    let shared_idx = std::sync::Arc::new(std::sync::Mutex::new(idx));
    let mut k = TutorKasten::mit_werkzeugen(
        Werkzeuge::new(v.clone()).mit_geteiltem_index(std::sync::Arc::clone(&shared_idx)),
        &skills::waehle(FREI),
        jetzt(),
    )
    .unwrap()
    .mit_grenze(Fachgrenze::neu(v, Some(&brett.id), None))
    .mit_auftrag("Erklaer mir Brewsterwinkel und Polarisation");

    let e = rufe(
        &mut k,
        "suche",
        json!({"text": "Brewsterwinkel Polarisation"}),
    );
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    let treffer = t["treffer"].as_array().unwrap();

    // Innocuously named solution PDF in `loesung_zu` stays strictly snippet-free live.
    let teil_b = treffer
        .iter()
        .find(|h| h["quelle"] == "19-Optik/Vorlesung_02_TeilB.pdf")
        .unwrap_or_else(|| panic!("expected hit for Vorlesung_02_TeilB.pdf in {t}"));
    assert!(
        teil_b.get("ausschnitt").is_none(),
        "loesung_zu PDF leaked snippet without cortex_cache refresh: {teil_b}"
    );

    // Far-apart multi-word hit in `Skript.pdf` keeps page 14 and opens `fundstelle`.
    let skript = treffer
        .iter()
        .find(|h| h["quelle"] == "19-Optik/Skript.pdf")
        .unwrap_or_else(|| panic!("expected hit for Skript.pdf in {t}"));
    assert_eq!(skript["seite"], 14, "{skript}");
    assert!(skript["ausschnitt"].is_string(), "{skript}");
    assert_eq!(t["fundstelle"]["quelle"], "19-Optik/Skript.pdf", "{t}");
    assert_eq!(t["fundstelle"]["seite"], 14, "{t}");

    // Fail-closed: if `cortexe` cannot be read as a directory, NO PDF snippet may be exposed.
    let cortexe_dir = v.path("cortexe");
    std::fs::remove_dir_all(&cortexe_dir).unwrap();
    std::fs::write(&cortexe_dir, "kaputt").unwrap();

    let mut k_kaputt = TutorKasten::mit_werkzeugen(
        Werkzeuge::new(v.clone()).mit_geteiltem_index(shared_idx),
        &skills::waehle(FREI),
        jetzt(),
    )
    .unwrap()
    .ohne_buehne()
    .mit_grenze(Fachgrenze::neu(v, Some(&brett.id), None))
    .mit_auftrag("Erklaer mir Brewsterwinkel");
    let e_kaputt = rufe(&mut k_kaputt, "suche", json!({"text": "Brewsterwinkel"}));
    assert!(!e_kaputt.fehler, "{}", e_kaputt.text);
    let t_kaputt = parse(&e_kaputt.text);
    for hit in t_kaputt["treffer"].as_array().unwrap() {
        if hit["typ"] == "pdf" {
            assert!(
                hit.get("ausschnitt").is_none(),
                "fail-closed violated when cortexe/ unreadable: {hit}"
            );
        }
    }
}

/// Regression test for Muss 2 (PR #1296): copies of innocuously named `loesung_zu` and
/// `altpruefungen` PDFs lying in `quellen/dateien/` (where `h["kennung"]` is absent) must still
/// stay strictly snippet-free via lowercased filename blocking in `PdfAusschnittRegel`.
#[test]
fn idx_02_tutor_suche_blocks_loesung_zu_and_altpruefung_copy_without_kennung() {
    use lern_core::bretter::{fachgrenze::Fachgrenze, whiteboards};
    use lern_core::dateien::{self, Schalter};
    use lern_core::index::Index;

    let (_d, w_base) = beispiel();
    let v = w_base.vault();
    v.set_device("pc").unwrap();

    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(drive.path().join("19-Optik")).unwrap();
    for q in [
        "19-Optik/Skript.pdf",
        "19-Optik/Vorlesung_02_TeilB.pdf",
        "19-Optik/Vorlesung_04_Zusatz.pdf",
        "19-Optik/Uebung_02.pdf",
    ] {
        std::fs::write(drive.path().join(q), "%PDF-1.4").unwrap();
    }
    let dv = dateien::einrichten(v, drive.path()).unwrap().id;
    dateien::schalter_setzen(v, dv, "19-Optik", Schalter::Cortex, true).unwrap();
    dateien::einlesen(v, dv).unwrap();

    let alle = dateien::dateien(v, dv).unwrap();
    let id_von = |p: &str| alle.iter().find(|f| f.pfad == p).unwrap().kennung;
    lern_core::cortex::einrichten(
        v,
        dv,
        "19-Optik",
        lern_core::cortex::Angaben {
            loesung_zu: BTreeMap::from([(
                id_von("19-Optik/Vorlesung_02_TeilB.pdf"),
                id_von("19-Optik/Uebung_02.pdf"),
            )]),
            altpruefungen: vec![lern_core::cortex::Altpruefung {
                datei: id_von("19-Optik/Vorlesung_04_Zusatz.pdf"),
                jahr: Some(2025),
                von: "unbekannt".into(),
                pruefer: None,
                aufgaben: Vec::new(),
                anmerkung: None,
            }],
            ..Default::default()
        },
    )
    .unwrap();

    // Place copies under `quellen/dateien/` (preferred by `pdf::orte` without Datei-Vault `kennung`).
    let eigen = v.path("quellen/dateien");
    std::fs::create_dir_all(&eigen).unwrap();
    std::fs::write(eigen.join("Vorlesung_02_TeilB.pdf"), "%PDF-1.4").unwrap();
    std::fs::write(eigen.join("Vorlesung_04_Zusatz.pdf"), "%PDF-1.4").unwrap();

    let seite = |nr, text: &str| lern_core::quelltext::SeitenText {
        seite: nr,
        text: text.into(),
    };
    lern_core::pdftext::ablegen(
        v,
        "19-Optik/Skript.pdf",
        &[seite(5, "Skript ueber Interferenzstreifen am Michelson")],
    )
    .unwrap();
    lern_core::pdftext::ablegen(
        v,
        "Vorlesung_02_TeilB.pdf",
        &[seite(
            1,
            "Geheime Musterloesung Interferenzstreifen Schritt 1",
        )],
    )
    .unwrap();
    lern_core::pdftext::ablegen(
        v,
        "Vorlesung_04_Zusatz.pdf",
        &[seite(
            1,
            "Geheime Altpruefung Interferenzstreifen Aufgabe 3",
        )],
    )
    .unwrap();

    let mut idx = Index::open(v).unwrap();
    idx.refresh().unwrap();

    let brett = whiteboards::anlegen(v, "19-Optik", jetzt()).unwrap();
    let shared_idx = std::sync::Arc::new(std::sync::Mutex::new(idx));
    let mut k = TutorKasten::mit_werkzeugen(
        Werkzeuge::new(v.clone()).mit_geteiltem_index(shared_idx),
        &skills::waehle(FREI),
        jetzt(),
    )
    .unwrap()
    .ohne_buehne()
    .mit_grenze(Fachgrenze::neu(v, Some(&brett.id), None))
    .mit_auftrag("Erklaer mir Interferenzstreifen");

    let e = rufe(&mut k, "suche", json!({"text": "Interferenzstreifen"}));
    assert!(!e.fehler, "{}", e.text);
    let t = parse(&e.text);
    let treffer = t["treffer"].as_array().unwrap();

    for kopie in ["Vorlesung_02_TeilB.pdf", "Vorlesung_04_Zusatz.pdf"] {
        let hit = treffer
            .iter()
            .find(|h| h["quelle"] == kopie)
            .unwrap_or_else(|| panic!("expected hit for copy {kopie} in {t}"));
        assert!(
            hit.get("ausschnitt").is_none(),
            "copy without kennung leaked snippet for {kopie}: {hit}"
        );
    }

    let skript = treffer
        .iter()
        .find(|h| h["quelle"] == "19-Optik/Skript.pdf")
        .unwrap_or_else(|| panic!("expected Skript.pdf hit in {t}"));
    assert!(
        skript["ausschnitt"].is_string(),
        "allowed script must still keep its snippet: {skript}"
    );
}

/// Karte 3453 (FB3453): on any open whiteboard (free, lesson, or exercise), `zeige_tafel` is
/// blocked deterministically (without dropping the tool definition) and steers to
/// `brett_block`/`brett_lege`. Without an open whiteboard (pure chat, open PDF) or in Begleit
/// mode beside a file, `zeige_tafel` keeps working.
#[test]
fn fb3453_blocks_zeige_tafel_on_open_whiteboard_and_allows_pdf_chat_begleit() {
    use lern_core::bretter::{self, begleit::Begleit, plan, uebung};

    let (_d, w) = beispiel();
    let v = w.vault();
    v.set_device("pc").unwrap();
    let t = jetzt();
    let wb = bretter::anlegen(v, "Linsen", None, None, None).unwrap();

    // 1) Open whiteboard via window context (`mit_offenem_brett`): tool stays in list (no cache bust),
    //    but execution fails with clear guidance to use board tiles and writes no tafel.
    let mut k_wb = kasten(&w, FREI).mit_offenem_brett(Some(wb.id.clone()));
    assert!(
        k_wb.werkzeuge().iter().any(|t| t.name == "zeige_tafel"),
        "zeige_tafel definition must stay stable for prompt caching"
    );
    let err_ctx = rufe(
        &mut k_wb,
        "zeige_tafel",
        json!({ "titel": "Skizze", "inhalt": "$f = 1/D$" }),
    );
    assert!(err_ctx.fehler, "expected guard error: {}", err_ctx.text);
    assert!(
        err_ctx.text.contains("offenen Whiteboard")
            && err_ctx.text.contains("brett_block")
            && err_ctx.text.contains("brett_lege"),
        "unexpected guard message: {}",
        err_ctx.text
    );
    assert!(lern_core::tafeln::liste(v, None).unwrap().is_empty());

    // 2) Open whiteboard via fresh stage state (`buehne::zustand_schreiben` with `Befehl::Brett`):
    //    blocked even without `mit_offenem_brett` (covers MCP / subscription role).
    let z_wb = buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(buehne::Befehl::Brett {
            brett: wb.id.clone(),
            titel: "Linsen".into(),
        }),
        ..buehne::Zustand::default()
    };
    buehne::zustand_schreiben(v, &z_wb, t).unwrap();
    let mut k_stage = kasten(&w, FREI);
    let err_stage = rufe(
        &mut k_stage,
        "zeige_tafel",
        json!({ "titel": "Skizze", "inhalt": "$n_1 \\sin\\alpha = n_2 \\sin\\beta$" }),
    );
    assert!(err_stage.fehler && err_stage.text.contains("offenen Whiteboard"));
    assert!(lern_core::tafeln::liste(v, None).unwrap().is_empty());

    // 3) Begleit mode beside an open file/PDF overrides the whiteboard guard when `anderes` is allowed.
    let begleit = Begleit {
        datei: "Optik/Skript.pdf".into(),
        anderes: true,
        ..Begleit::default()
    };
    let mut k_begleit = kasten(&w, FREI)
        .mit_offenem_brett(Some(wb.id.clone()))
        .mit_begleit(Some(begleit));
    let ok_begleit = rufe(
        &mut k_begleit,
        "zeige_tafel",
        json!({ "titel": "Nebenrechnung", "inhalt": "$x = 2$" }),
    );
    assert!(!ok_begleit.fehler, "{}", ok_begleit.text);

    // 4) Open PDF on stage (no whiteboard): `zeige_tafel` works.
    let z_pdf = buehne::Zustand {
        ansicht: "dateien".into(),
        buehne: Some(buehne::Befehl::Pdf {
            datei: "Optik/Skript.pdf".into(),
            seite: 3,
            markiere: None,
        }),
        ..buehne::Zustand::default()
    };
    buehne::zustand_schreiben(v, &z_pdf, t).unwrap();
    let mut k_pdf = kasten(&w, FREI);
    let ok_pdf = rufe(
        &mut k_pdf,
        "zeige_tafel",
        json!({ "titel": "PDF-Skizze", "inhalt": "$c = \\lambda f$" }),
    );
    assert!(!ok_pdf.fehler, "{}", ok_pdf.text);

    // 5) Exercise whiteboard (`ablauf == "uebung"`): `zeige_tafel` is also blocked on an open board.
    let drive = tempfile::tempdir().unwrap();
    std::fs::write(drive.path().join("Blatt 5.pdf"), "%PDF").unwrap();
    let vid = lern_core::dateien::einrichten(v, drive.path()).unwrap().id;
    lern_core::dateien::einlesen(v, vid).unwrap();
    let blatt = lern_core::dateien::dateien(v, vid).unwrap()[0]
        .kennung
        .to_string();
    let wunsch: uebung::UebungWunsch =
        serde_json::from_value(json!({"blatt": blatt, "theorie_zuerst": false, "selbst": true}))
            .unwrap();
    let p = plan::plan_aus("Titel: Blatt 5\n1. Aufgabe 1: Berechne F").unwrap();
    let ub_id = uebung::beginne(v, &wunsch, &p, t).unwrap().kopf.id;
    let tafeln_vorher = lern_core::tafeln::liste(v, None).unwrap().len();
    let mut k_uebung = kasten(&w, FREI).mit_offenem_brett(Some(ub_id));
    let err_uebung = rufe(
        &mut k_uebung,
        "zeige_tafel",
        json!({ "titel": "Hinweis", "inhalt": "$F = m \\cdot a$" }),
    );
    assert!(
        err_uebung.fehler
            && err_uebung.text.contains("offenen Whiteboard")
            && err_uebung.text.contains("brett_block"),
        "{}",
        err_uebung.text
    );
    assert_eq!(
        lern_core::tafeln::liste(v, None).unwrap().len(),
        tafeln_vorher
    );
}

/// Karte 3343 (IDX-06): `mit_max_suche(Some(1))` lets the 1st pure search/read call pass,
/// rejects the 2nd deterministically with `SUCH_BUDGET_HINWEIS`, keeps the tool list
/// byte-identical and write/stage tools (`zeige_tafel`, `brett_block`, `frage_stellen`) usable;
/// `None` stays unlimited.
#[test]
fn idx06_tutor_kasten_enforces_cache_stable_search_budget() {
    for name in [
        "suche",
        "datei_finden",
        "dateien_ordner",
        "pdf_seiten",
        "datei_lesen",
        "lies",
        "cortex_frage",
        "cortex_zettel",
    ] {
        assert!(ist_such_werkzeug(name), "{name} must count as search/read");
    }
    for name in ["brett_block", "zeige_tafel", "zeige_pdf", "frage_stellen"] {
        assert!(
            !ist_such_werkzeug(name),
            "{name} must stay outside search budget"
        );
    }

    let (_d, w) = beispiel();
    let v = w.vault();
    v.set_device("pc").unwrap();

    let k_unbegrenzt = kasten(&w, FREI);
    let mut k = kasten(&w, FREI).mit_max_suche(Some(1));
    let defs_vorher = k.werkzeuge();
    assert_eq!(
        defs_vorher,
        k_unbegrenzt.werkzeuge(),
        "tool definitions must stay byte-identical with max_suche"
    );

    let e1 = rufe(&mut k, "suche", json!({"text": "Federpendel"}));
    assert!(!e1.fehler, "1st search call must pass: {}", e1.text);
    assert_eq!(k.runde().suche_aufrufe, 1);

    let e2 = rufe(&mut k, "lies", json!({"id": LEKTION}));
    assert!(e2.fehler, "2nd search/read call must be rejected");
    assert_eq!(e2.text, SUCH_BUDGET_HINWEIS);
    assert_eq!(k.runde().suche_aufrufe, 1);
    assert_eq!(
        k.werkzeuge(),
        defs_vorher,
        "tool definitions must stay byte-identical after budget is hit"
    );

    // Stage tool remains allowed after search budget is exhausted.
    let tafel = rufe(
        &mut k,
        "zeige_tafel",
        json!({"titel": "Merksatz", "inhalt": "$\\omega = \\sqrt{D/m}$"}),
    );
    assert!(
        !tafel.fehler,
        "zeige_tafel must stay allowed: {}",
        tafel.text
    );

    // Board write tool (`brett_block`) remains allowed after search budget is exhausted.
    optik_skript_anlegen(v);
    let block_erg = rufe(
        &mut k,
        "brett_block",
        block("$\\frac{Q}{\\varepsilon_0}$", "Wir starten bei Gauß."),
    );
    assert!(
        !block_erg.fehler,
        "brett_block must stay allowed: {}",
        block_erg.text
    );

    // `max_suche = None` stays unlimited (for Vorbereiten / Bauen).
    let mut k_frei = kasten(&w, FREI).mit_max_suche(None);
    for (name, args) in [
        ("suche", json!({"text": "Federpendel"})),
        ("lies", json!({"id": LEKTION})),
        ("lies", json!({"id": FORMELKARTE})),
    ] {
        let e = rufe(&mut k_frei, name, args);
        assert!(
            !e.fehler,
            "{name} must pass when max_suche is None: {}",
            e.text
        );
    }
    assert_eq!(k_frei.runde().suche_aufrufe, 3);
}

#[test]
fn bf_t25_formel_gate_blocks_formula_tools_and_allows_qualitative_tiles() {
    use lern_core::didaktik_policy::FormelGate;

    let (_d, w) = beispiel();
    let v = w.vault();
    v.set_device("pc").unwrap();
    optik_skript_anlegen(v);

    let mut locked = kasten(&w, FREI).mit_formel_gate(Some(FormelGate::Locked));

    // `zeige_tafel` with equation markdown is rejected while locked.
    let tafel_formel = rufe(
        &mut locked,
        "zeige_tafel",
        json!({"titel": "Kraftgesetz", "markdown": "$$F = m \\cdot a$$"}),
    );
    assert!(
        tafel_formel.fehler && tafel_formel.text.contains("Formel-Gate"),
        "formula zeige_tafel must be rejected: {}",
        tafel_formel.text
    );

    // Qualitative `zeige_tafel` (text/sketch without equations) passes while locked.
    let tafel_quali = rufe(
        &mut locked,
        "zeige_tafel",
        json!({"titel": "Kraftwirkung", "markdown": "Je größer die Kraft auf denselben Körper, desto stärker ändert sich seine Bewegung."}),
    );
    assert!(
        !tafel_quali.fehler,
        "qualitative zeige_tafel must pass: {}",
        tafel_quali.text
    );

    // `brett_block` with `art: "formel"` (or element `art: "formel"` / `"rechnung"`) is rejected.
    let block_formel = rufe(
        &mut locked,
        "brett_block",
        block("$$F = m \\cdot a$$", "Das Kraftgesetz."),
    );
    assert!(
        block_formel.fehler && block_formel.text.contains("Formel-Gate"),
        "formula brett_block must be rejected: {}",
        block_formel.text
    );

    let block_art_formel = rufe(
        &mut locked,
        "brett_block",
        json!({
            "thema": "Mechanik",
            "art": "formel",
            "elemente": [{"id": "t1", "art": "text", "titel": "Idee", "text": "Qualitativ"}],
            "schritte": [{"kacheln": ["t1"], "satz": "Wir schauen qualitativ."}]
        }),
    );
    assert!(
        block_art_formel.fehler && block_art_formel.text.contains("Formel-Gate"),
        "brett_block(art: formel) must be rejected: {}",
        block_art_formel.text
    );

    // `brett_lege` with `art: "rechnung"` is rejected while locked.
    let lege_rechnung = rufe(
        &mut locked,
        "brett_lege",
        json!({
            "thema": "Mechanik",
            "elemente": [{"art": "rechnung", "titel": "Umformung", "text": "a = F/m"}]
        }),
    );
    assert!(
        lege_rechnung.fehler && lege_rechnung.text.contains("Formel-Gate"),
        "rechnung brett_lege must be rejected: {}",
        lege_rechnung.text
    );

    // Qualitative `brett_lege` (`art: "text"`) passes while locked.
    let lege_text = rufe(
        &mut locked,
        "brett_lege",
        json!({
            "lektion": LEKTION,
            "elemente": [{"art": "text", "x": 0, "y": 0, "titel": "Wirkmodell", "text": "Mehr Schub beschleunigt stärker."}]
        }),
    );
    assert!(
        !lege_text.fehler,
        "qualitative brett_lege must pass: {}",
        lege_text.text
    );

    // With `FormelGate::Unlocked`, both `zeige_tafel` and `brett_block` pass.
    let mut unlocked = kasten(&w, FREI).mit_formel_gate(Some(FormelGate::Unlocked));
    let tafel_frei = rufe(
        &mut unlocked,
        "zeige_tafel",
        json!({"titel": "Kraftgesetz", "markdown": "$$F = m \\cdot a$$"}),
    );
    assert!(
        !tafel_frei.fehler,
        "unlocked zeige_tafel must pass: {}",
        tafel_frei.text
    );
    let block_frei = rufe(
        &mut unlocked,
        "brett_block",
        block("$\\frac{Q}{\\varepsilon_0}$", "Wir starten bei Gauß."),
    );
    assert!(
        !block_frei.fehler,
        "unlocked brett_block must pass: {}",
        block_frei.text
    );
}
