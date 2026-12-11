//! Contract test: a real lesson session writes its events through the real
//! write paths, and the readers (progress, "Heute", grade, brain) see them.
//! If someone renames a field or an `art` value on one side only, this fails.

use std::path::{Path, PathBuf};
use std::time::Duration;

use lern_core::ablauf::{self, Note};
use lern_core::fortschritt;
use lern_core::gehirn::{self, Beherrschung, BelegArt, Gehirn, Koennen};
use lern_core::lektion::Stufe;
use lern_core::lernen::{self, Aktion, Lernsitzung};
use lern_core::{altpruefung, heute, log, probepruefung, Id, Vault};
use serde_json::{json, Value};

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
const BEWEGUNG: &str = "01M61H2CXWNDKDPCMWBTHB7E1W";
const KREIS: &str = "01M61H2D2M8Z9H78PY1GW8TQPM";
const PERIODE: &str = "01M61H2D6QG3Q2ZTRYJQDJR2K0";

/// An extra step with a self comparison (the example lesson has none). It
/// teaches the period node, so only a counted self comparison lifts that
/// node from "with help" to "alone".
const DEUTUNG: &str = "## Deutung {#s-deutung lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}

:::frage
Warum hängt $T$ nicht von der Amplitude ab?
:::

:::loesung
Weil die Rückstellkraft linear in $x$ ist.
:::

";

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

/// The synthetic example vault, copied into a temp dir, with a self
/// comparison step inserted before the closing step.
fn vault() -> (tempfile::TempDir, Vault) {
    vault_mit(&[])
}

/// Like [`vault`], then each `(old, new)` replaced once in the lesson, so a
/// run can move `lehrt=` to the step whose path it checks.
fn vault_mit(ersetzen: &[(&str, &str)]) -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let beispiel = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&beispiel, dir.path());
    let datei = dir.path().join(
        "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/lektionen/\
         01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md",
    );
    let text = std::fs::read_to_string(&datei).unwrap();
    let mut text = text.replacen("## Abschluss", &format!("{DEUTUNG}## Abschluss"), 1);
    for (alt, neu) in ersetzen {
        // A silent no-op replacement would leave the old `lehrt=` in place.
        assert!(text.contains(alt), "{alt} not in the lesson");
        text = text.replacen(alt, neu, 1);
    }
    std::fs::write(&datei, text).unwrap();
    let vault = Vault::open(dir.path()).unwrap();
    vault.set_device("test").unwrap();
    (dir, vault)
}

fn id(s: &str) -> Id {
    s.parse().unwrap()
}

fn s(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

fn tu(l: &mut Lernsitzung, nr: &mut u64, aktion: Value) {
    *nr += 1;
    let aktion: Aktion = serde_json::from_value(aktion).unwrap();
    l.aktion(aktion.clone(), s(*nr))
        .unwrap_or_else(|e| panic!("{aktion:?}: {e}"));
}

fn sitzungs_log(vault: &Vault) -> Vec<serde_json::Map<String, Value>> {
    log::read_all(&vault.path("sitzungen")).unwrap().events
}

/// Plays the whole lesson at mask A: unit, factor/sign and right in the
/// first step, wrong then hint in the second, a wrong choice and the solution in the
/// third, an open answer with a self comparison in the fourth, then the end.
fn spiele(vault: &Vault) {
    spiele_mit(
        vault,
        &[
            json!({"art": "auswahl", "wahl": [0]}),
            json!({"art": "loesung"}),
        ],
    );
}

/// Like [`spiele`], but with the given actions in s-auswahl.
fn spiele_mit(vault: &Vault, auswahl: &[Value]) {
    let (mut l, _) = Lernsitzung::starte(vault, id(LEKTION), Some(Stufe::A), s(0)).unwrap();
    let mut t = 0;
    let l = &mut l;
    // A skips the pure bet step s-wette (FORMAT.md, Stufen-Masken).
    tu(l, &mut t, json!({"art": "weiter"}));
    // s-ansatz
    tu(
        l,
        &mut t,
        json!({"art": "versuch", "text": "D/m", "sicherheit": 30}),
    );
    tu(l, &mut t, json!({"art": "versuch", "text": "2*sqrt(D/m)"}));
    tu(l, &mut t, json!({"art": "versuch", "text": "sqrt(D/m)"}));
    tu(l, &mut t, json!({"art": "weiter"}));
    // s-periode
    tu(l, &mut t, json!({"art": "versuch", "text": "5 s"}));
    tu(l, &mut t, json!({"art": "hinweis"}));
    tu(l, &mut t, json!({"art": "versuch", "text": "3,14 s"}));
    tu(l, &mut t, json!({"art": "weiter"}));
    // s-auswahl
    for a in auswahl {
        tu(l, &mut t, a.clone());
    }
    tu(l, &mut t, json!({"art": "weiter"}));
    // s-deutung
    tu(
        l,
        &mut t,
        json!({"art": "versuch", "text": "Weil die Kraft linear ist."}),
    );
    tu(
        l,
        &mut t,
        json!({"art": "selbstvergleich", "richtig": true}),
    );
    tu(l, &mut t, json!({"art": "weiter"}));
    // Empty s-abschluss is skipped straight to the key statement.
    tu(
        l,
        &mut t,
        json!({"art": "ende", "kernaussage": "T hängt nicht von A ab."}),
    );
}

fn arten(events: &[serde_json::Map<String, Value>], schritt: &str) -> Vec<String> {
    events
        .iter()
        .filter(|e| e.get("schritt").and_then(Value::as_str) == Some(schritt))
        .map(|e| {
            let art = e["art"].as_str().unwrap().to_string();
            match e.get("ergebnis").and_then(Value::as_str) {
                Some(erg) => format!("{art}:{erg}"),
                None => art,
            }
        })
        .collect()
}

#[test]
fn the_session_writes_the_v1_vocabulary() {
    let (_d, vault) = vault();
    spiele(&vault);
    let events = sitzungs_log(&vault);

    let sitzung = events[0]["sitzung"].clone();
    assert!(events.iter().all(|e| e["sitzung"] == sitzung));
    assert!(events.iter().all(|e| e["lektion"] == LEKTION));
    assert_eq!(events[0]["art"], "start");
    assert_eq!(events[0]["modus"], "lern");
    assert_eq!(events[0]["stufe"], "A");

    assert_eq!(
        arten(&events, "s-ansatz"),
        [
            "schritt",
            "versuch:einheit",
            "fehlertyp",
            "versuch:faktor_vorzeichen",
            "fehlertyp",
            "versuch:richtig"
        ]
    );
    // The error types follow their attempt: the checker's unit verdict, then
    // the Fehlbild's `(faktor)`.
    let typen: Vec<(&Value, &Value)> = events
        .iter()
        .filter(|e| e["art"] == "fehlertyp")
        .map(|e| (&e["typ"], &e["quelle"]))
        .collect();
    assert_eq!(
        typen[..2],
        [
            (&json!("einheit"), &json!("pruefer")),
            (&json!("faktor"), &json!("fehlbild"))
        ]
    );
    let faktor = events
        .iter()
        .find(|e| e.get("ergebnis") == Some(&json!("faktor_vorzeichen")))
        .unwrap();
    // `faktor` in the lesson is the misconception type, `faktor_vorzeichen`
    // the checker's verdict: fehlbild 0 is the `(faktor)` one.
    assert_eq!(faktor["fehlbild"], 0);
    assert_eq!(faktor["text"], "2*sqrt(D/m)");
    assert_eq!(
        arten(&events, "s-periode")[1..],
        ["versuch:falsch", "hinweis", "versuch:richtig"]
    );
    let hinweis = events.iter().find(|e| e["art"] == "hinweis").unwrap();
    assert_eq!(hinweis["stufe"], 1);
    assert_eq!(
        arten(&events, "s-auswahl")[1..],
        ["versuch:falsch", "fehlertyp", "loesung"]
    );
    let auswahl = events
        .iter()
        .find(|e| e.get("schritt") == Some(&json!("s-auswahl")) && e["art"] == "versuch")
        .unwrap();
    assert_eq!(auswahl["wahl"], json!([0]));
    assert_eq!(
        arten(&events, "s-deutung")[1..],
        ["versuch:offen", "selbstvergleich"]
    );
    let vergleich = events
        .iter()
        .find(|e| e["art"] == "selbstvergleich")
        .unwrap();
    assert_eq!(vergleich["richtig"], true);

    let ende = events.last().unwrap();
    assert_eq!(ende["art"], "ende");
    assert_eq!(ende["grund"], "fertig");
    assert_eq!(ende["kernaussage"], "T hängt nicht von A ab.");
    assert!(ende.get("schritt").is_none());
}

#[test]
fn grades_are_read_from_the_written_events() {
    let (_d, vault) = vault();
    spiele(&vault);
    let events = sitzungs_log(&vault);
    assert_eq!(ablauf::note(&events, "s-ansatz"), Some(Note::Gut));
    assert_eq!(ablauf::note(&events, "s-periode"), Some(Note::Schwer));
    assert_eq!(ablauf::note(&events, "s-auswahl"), Some(Note::Nochmal));
    assert_eq!(ablauf::note(&events, "s-deutung"), Some(Note::Gut));
    assert_eq!(ablauf::fruehere_starts(&vault, id(LEKTION)).unwrap(), 1);
}

#[test]
fn the_brain_sees_the_session() {
    let (_d, vault) = vault();
    let g = Gehirn::laden(&vault).unwrap();
    let vorher = g.beherrschung_laden(&vault).unwrap();
    assert!(vorher.values().all(|b| *b == Beherrschung::Neu));

    spiele(&vault);
    let m = g.beherrschung_laden(&vault).unwrap();
    // Wrong tries without a hint, then right, at mask A: alone.
    assert_eq!(m[&id(BEWEGUNG)], Beherrschung::Allein);
    assert_eq!(m[&id(KREIS)], Beherrschung::Allein);
    // s-periode needed a hint (with help), but s-deutung teaches the same
    // node and was solved by a self comparison without help: alone.
    assert_eq!(m[&id(PERIODE)], Beherrschung::Allein);
}

/// Only s-periode teaches the period node, so its hint decides.
#[test]
fn the_learning_state_reads_the_written_events() {
    let (_d, vault) = vault();
    let jetzt = || chrono::Local::now().fixed_offset();
    let vorher = gehirn::lernstand(&vault, jetzt()).unwrap();
    assert!(vorher.knoten.values().all(|k| k.koennen == Koennen::Kaum));
    assert!(vorher.knoten.values().all(|k| k.belege == 0));

    spiele(&vault);
    let l = gehirn::lernstand(&vault, jetzt()).unwrap();
    for k in [BEWEGUNG, KREIS, PERIODE] {
        let k = l.knoten(id(k)).unwrap();
        assert!(k.staerke > 0.0, "{k:?}");
        assert_eq!(k.tage, 1);
        assert_eq!(k.herkunft[0].art, BelegArt::Lektion);
        assert!(k.herkunft[0].titel.contains(':'), "{k:?}");
    }
    // The chain of the example runs through all three, used in one session.
    assert!(l.kanten.iter().any(|k| k.gemeinsam == 1 && k.staerke > 0.0));
    assert!(!l.ketten.is_empty());
    let thema = l.themen.values().next().unwrap();
    assert_eq!(thema.knoten, 3);
}

/// What `beleg_melden` writes is what the learning state reads; the readers of lessons and
/// sessions pass over it.
#[test]
fn the_learning_state_reads_evidence_of_the_tutor_and_older_readers_pass_over_it() {
    let (_d, vault) = vault();
    let jetzt = || chrono::Local::now().fixed_offset();
    spiele(&vault);
    let vorher = gehirn::lernstand(&vault, jetzt()).unwrap();
    let sitzungen = lern_core::gefuehrt::liste(&vault).unwrap().len();
    lern_core::gefuehrt::beleg_melden(
        &vault,
        &lern_core::gefuehrt::Beleg {
            knoten: vec![PERIODE.into()],
            ergebnis: "falsch".into(),
            form: Some("frage".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let l = gehirn::lernstand(&vault, jetzt()).unwrap();
    let k = l.knoten(id(PERIODE)).unwrap();
    assert!(k.staerke < vorher.knoten(id(PERIODE)).unwrap().staerke);
    assert!(k.herkunft.iter().any(|b| b.titel == "Tutor: Frage"));
    assert_eq!(
        l.knoten(id(KREIS)).unwrap().staerke,
        vorher.knoten(id(KREIS)).unwrap().staerke
    );
    let events = sitzungs_log(&vault);
    assert_eq!(ablauf::note(&events, "s-periode"), Some(Note::Schwer));
    assert_eq!(lern_core::gefuehrt::liste(&vault).unwrap().len(), sitzungen);
}

/// A withdrawn piece of evidence leaves the learning state, its trust and the list to check as
/// they were before it (KERN-2).
#[test]
fn a_withdrawn_piece_of_evidence_leaves_the_state_as_before() {
    let (_d, vault) = vault();
    let jetzt = chrono::Local::now().fixed_offset();
    spiele(&vault);
    let vorher = gehirn::lernstand(&vault, jetzt).unwrap();
    let pruefen_vorher = gehirn::nachpruefen(&vault, jetzt, None).unwrap();
    let (_, beleg) = lern_core::gefuehrt::beleg_melden(
        &vault,
        &lern_core::gefuehrt::Beleg {
            knoten: vec![PERIODE.into()],
            ergebnis: "falsch".into(),
            fehler: Some("verstaendnis".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let mit = gehirn::lernstand(&vault, jetzt).unwrap();
    assert_ne!(mit.knoten(id(PERIODE)), vorher.knoten(id(PERIODE)));
    lern_core::gefuehrt::beleg_zurueck(&vault, &beleg.to_string()).unwrap();
    let nachher = gehirn::lernstand(&vault, jetzt).unwrap();
    let k = nachher.knoten(id(PERIODE)).unwrap();
    let v = vorher.knoten(id(PERIODE)).unwrap();
    assert_eq!(
        (k.staerke, k.vertrauen, k.gewissheit, k.belege),
        (v.staerke, v.vertrauen, v.gewissheit, v.belege)
    );
    assert_eq!(nachher, vorher);
    assert_eq!(
        gehirn::nachpruefen(&vault, jetzt, None).unwrap(),
        pruefen_vorher
    );
}

/// The app also carries areas outside university: no exam, no date, no folder for them.
#[test]
fn a_subject_without_exam_or_date_has_a_learning_state() {
    let (d, vault) = vault();
    let fach = d
        .path()
        .join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/fach.md");
    let text = std::fs::read_to_string(&fach).unwrap();
    let ohne: Vec<&str> = text
        .lines()
        .filter(|z| !z.starts_with("datum:") && !z.starts_with("zeit:"))
        .collect();
    std::fs::write(
        &fach,
        ohne.join(
            "
",
        ) + "
",
    )
    .unwrap();
    assert!(!fach.parent().unwrap().join("pruefungen").exists());

    spiele(&vault);
    let jetzt = chrono::Local::now().fixed_offset();
    let a = gehirn::ansicht(&vault, jetzt).unwrap();
    assert!(a.knoten.iter().all(|k| k.stand.staerke > 0.0));
    assert_eq!(a.themen.len(), 1);
    assert!(!a.kanten.is_empty());
}

/// A real mock exam through the write paths: its topic reaches all three nodes.
#[test]
fn the_learning_state_reads_a_corrected_mock_exam() {
    let (d, vault) = vault();
    let fach = "01M61H2CE45YKR6N0PCTWSMM3C";
    let thema = "01M61H2CKRFX9D24ABQ3HJ2CND";
    let ordner = d.path().join(format!("faecher/{fach}-testfach-mechanik"));
    let datei = ordner.join("pruefungen/01M61H2E0000000000000000P1-probe.md");
    std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
    std::fs::write(
        &datei,
        format!(
            "---
id: 01M61H2E0000000000000000P1
typ: pruefung
schema: 1
titel: Probe
fach: {fach}
art: pruefung
dauer: 60
teilaufgaben:
- nr: '1'
  punkte: 10
  themen: [{thema}]
---
"
        ),
    )
    .unwrap();
    let (geladen, kaputt) = altpruefung::lade_fach(&ordner).unwrap();
    assert!(kaputt.is_empty(), "{kaputt:?}");
    let p = &geladen[0];

    let probe = probepruefung::starte(&vault, p, None).unwrap();
    let jetzt = || chrono::Local::now().fixed_offset();
    let l = gehirn::lernstand(&vault, jetzt()).unwrap();
    assert!(l.knoten.values().all(|k| k.belege == 0));

    probepruefung::gib_ab(&vault, probe).unwrap();
    probepruefung::korrigiere(&vault, probe, p, "1", 5.0, None, None).unwrap();
    let l = gehirn::lernstand(&vault, jetzt()).unwrap();
    let k = l.knoten(id(PERIODE)).unwrap();
    assert_eq!(k.belege, 1);
    assert_eq!(k.herkunft[0].art, BelegArt::Probe);
    assert_eq!(k.herkunft[0].wert, 0.5);
    assert_eq!(k.herkunft[0].gewicht, 0.3);
}

#[test]
fn the_brain_sees_the_hint() {
    let (_d, vault) = vault_mit(&[(
        "{#s-deutung lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}",
        "{#s-deutung}",
    )]);
    spiele(&vault);
    let m = Gehirn::laden(&vault)
        .unwrap()
        .beherrschung_laden(&vault)
        .unwrap();
    assert_eq!(m[&id(PERIODE)], Beherrschung::MitHilfe);
}

/// Only s-auswahl teaches the period node, so the choice path decides.
fn nur_auswahl_lehrt_periode() -> (tempfile::TempDir, Vault) {
    vault_mit(&[
        (
            "{#s-deutung lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}",
            "{#s-deutung}",
        ),
        (
            "verdeckt_ab=C lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}",
            "verdeckt_ab=C}",
        ),
        (
            "{#s-auswahl verdeckt_ab=A}",
            "{#s-auswahl verdeckt_ab=A lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}",
        ),
    ])
}

#[test]
fn the_brain_sees_guessing_and_the_solution() {
    // A wrong choice, then the right one: guessed, so with help, not alone.
    let (_d, vault) = nur_auswahl_lehrt_periode();
    spiele_mit(
        &vault,
        &[
            json!({"art": "auswahl", "wahl": [0]}),
            json!({"art": "auswahl", "wahl": [1]}),
        ],
    );
    let m = Gehirn::laden(&vault)
        .unwrap()
        .beherrschung_laden(&vault)
        .unwrap();
    assert_eq!(m[&id(PERIODE)], Beherrschung::MitHilfe);

    // A wrong choice, then the solution: only seen. The flow accepts no
    // answer once the solution is open, so this holds even without the
    // brain's `loesung` rule; the rule only guards foreign logs.
    let (_d, vault) = nur_auswahl_lehrt_periode();
    spiele(&vault);
    let m = Gehirn::laden(&vault)
        .unwrap()
        .beherrschung_laden(&vault)
        .unwrap();
    assert_eq!(m[&id(PERIODE)], Beherrschung::Gesehen);
}

#[test]
fn heute_sees_the_finished_session() {
    let (_d, vault) = vault();
    spiele(&vault);
    // "Now" is the written start time, so the test cannot fail at midnight.
    let start = &sitzungs_log(&vault)[0];
    let jetzt = chrono::DateTime::parse_from_rfc3339(start["t"].as_str().unwrap()).unwrap();
    let h = heute::heute(&vault, jetzt).unwrap();
    let letzte = h.letzte_sitzung.expect("last session");
    assert_eq!(letzte.lektion, LEKTION);
    assert!(letzte.fertig);
    // Six steps, A skips s-wette and the empty closing step s-abschluss.
    assert_eq!(letzte.schritte_erreicht, 4);
    assert_eq!(h.tage_seit_letzter_lernsitzung, Some(0));
}

#[test]
fn progress_written_by_melde_stufe_sets_the_level_of_the_next_session() {
    // The lesson session itself writes nothing to `fortschritt/` (see PR):
    // the level is reported separately. Writer and readers must agree.
    let (_d, vault) = vault();
    assert_eq!(
        lernen::stufe_aus_fortschritt(&vault, id(LEKTION)).unwrap(),
        Stufe::C
    );
    fortschritt::melde_stufe(&vault, LEKTION, fortschritt::Stufe::H, "Vertrag").unwrap();
    assert_eq!(
        lernen::stufe_aus_fortschritt(&vault, id(LEKTION)).unwrap(),
        Stufe::H
    );
    fortschritt::melde_stufe(&vault, LEKTION, fortschritt::Stufe::AVorlaeufig, "Vertrag").unwrap();
    assert_eq!(
        lernen::stufe_aus_fortschritt(&vault, id(LEKTION)).unwrap(),
        Stufe::A
    );
    let liste = lernen::lektionen(&vault).unwrap();
    assert_eq!(liste[0].stufe, Stufe::A);

    let gelesen = log::read_all(&vault.path("fortschritt")).unwrap();
    let stand = fortschritt::stand(&gelesen.events, fortschritt::standard_abstand);
    assert_eq!(stand[LEKTION].stufe, fortschritt::Stufe::AVorlaeufig);

    // The brain lifts every node of the lesson from the progress log.
    let m = Gehirn::laden(&vault)
        .unwrap()
        .beherrschung_laden(&vault)
        .unwrap();
    for k in [BEWEGUNG, KREIS, PERIODE] {
        assert_eq!(m[&id(k)], Beherrschung::Allein);
    }
}
