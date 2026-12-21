use std::path::{Path, PathBuf};

use serde_json::json;

use super::*;

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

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

/// A copy of the synthetic example vault with a device name.
fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let beispiel = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&beispiel, dir.path());
    let vault = Vault::open(dir.path()).unwrap();
    vault.set_device("test").unwrap();
    (dir, vault)
}

fn s(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

fn aktion(json: serde_json::Value) -> Aktion {
    serde_json::from_value(json).unwrap()
}

fn sitzungs_log(vault: &Vault) -> Vec<Value> {
    let gelesen = log::read_all(&vault.path("sitzungen")).unwrap();
    gelesen.events.into_iter().map(Value::Object).collect()
}

fn starte(vault: &Vault, stufe: Option<Stufe>) -> (Lernsitzung, Stand) {
    Lernsitzung::starte(vault, LEKTION.parse().unwrap(), stufe, s(0)).unwrap()
}

#[test]
fn lists_the_lessons_of_the_vault() {
    let (_d, vault) = vault();
    let liste = lektionen(&vault).unwrap();
    assert_eq!(liste.len(), 1);
    assert_eq!(liste[0].id, LEKTION);
    assert_eq!(liste[0].titel, "Federpendel (Beispiel)");
    assert_eq!(liste[0].dauer_min, Some(15));
    assert_eq!(liste[0].stufe, Stufe::C);
    // The topic links "Fächer" to the lesson: a click on the topic opens its learning path.
    assert_eq!(
        liste[0].thema.as_deref(),
        Some("01M61H2CKRFX9D24ABQ3HJ2CND")
    );
    // The applet key lets a topic open its applet without a lesson.
    assert_eq!(liste[0].applet.as_deref(), Some("test-feder"));
    assert_eq!(liste[0].rolle, None);
}

#[test]
fn start_writes_the_start_event_into_the_vault() {
    let (_d, vault) = vault();
    let (_l, stand) = starte(&vault, None);
    assert_eq!(stand.ansicht.phase, Phase::Einleitung);
    assert_eq!(stand.ansicht.stufe, Stufe::C);
    assert_eq!(stand.applet.as_deref(), Some("test-feder"));
    assert_eq!(stand.titel, "Federpendel (Beispiel)");
    let log = sitzungs_log(&vault);
    assert_eq!(log.len(), 1);
    assert_eq!(log[0]["art"], "start");
    assert_eq!(log[0]["sitzung"], stand.sitzung.as_str());
    // The mask goes out from the start: values hidden only once a question is open.
    assert_eq!(
        serde_json::to_value(&stand.nachrichten).unwrap(),
        json!([{"protokoll": 1, "typ": "ausblenden", "teile": []}])
    );
}

#[test]
fn the_depth_of_the_hour_goes_into_the_start_event_and_wo_bin_ich() {
    use crate::tiefe::Tiefe;
    let (_d, vault) = vault();
    // Without a choice: `voll`, written all the same, so the log says what the hour was.
    let (_l, _) = starte(&vault, None);
    assert_eq!(sitzungs_log(&vault)[0]["tiefe"], "voll");
    let (_d2, vault) = self::vault();
    Lernsitzung::starte_mit(
        &vault,
        LEKTION.parse().unwrap(),
        None,
        Tiefe::Knapp,
        None,
        s(0),
    )
    .unwrap();
    assert_eq!(sitzungs_log(&vault)[0]["tiefe"], "knapp");
    let w = crate::wobinich::laufend(&vault, chrono::Local::now().fixed_offset())
        .unwrap()
        .unwrap();
    assert_eq!(w.tiefe, "knapp");
    assert!(
        w.als_text().contains("Tiefe: knapp (Nur die Kernideen"),
        "{}",
        w.als_text()
    );
}

#[test]
fn the_level_comes_from_the_progress_log() {
    let (_d, vault) = vault();
    fortschritt::melde_stufe(&vault, LEKTION, fortschritt::Stufe::AVorlaeufig, "test").unwrap();
    let (_l, stand) = starte(&vault, None);
    assert_eq!(stand.ansicht.stufe, Stufe::A);
    let (_l, stand) = starte(&vault, Some(Stufe::H));
    assert_eq!(stand.ansicht.stufe, Stufe::H, "an explicit choice wins");
}

#[test]
fn unknown_lessons_and_missing_devices_fail_clearly() {
    let (_d, vault) = vault();
    let fach = "01M61H2CE45YKR6N0PCTWSMM3C".parse().unwrap();
    let r = Lernsitzung::starte(&vault, fach, None, s(0));
    assert_eq!(r.err().unwrap().to_string(), "Diese Lektion gibt es nicht.");

    let dir = tempfile::tempdir().unwrap();
    let beispiel = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&beispiel, dir.path());
    let ohne = Vault::open(dir.path()).unwrap();
    let r = Lernsitzung::starte(&ohne, LEKTION.parse().unwrap(), None, s(0));
    assert!(matches!(r.err().unwrap(), AblaufFehler::KeinGeraet));
}

#[test]
fn actions_arrive_as_json_and_use_the_real_checker() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    l.aktion(aktion(json!({"art": "weiter"})), s(1)).unwrap();
    l.aktion(aktion(json!({"art": "ueberspringen"})), s(2))
        .unwrap();
    let stand = l
        .aktion(
            aktion(json!({"art": "versuch", "text": "sqrt(m/D)", "sicherheit": 40})),
            s(3),
        )
        .unwrap();
    let schritt = stand.ansicht.schritte.last().unwrap();
    assert_eq!(schritt.id, "s-ansatz");
    assert!(schritt.rueckfrage.as_ref().unwrap().contains("Frequenz"));
    let mut log = sitzungs_log(&vault);
    // The Fehlbild's type is remembered right after the attempt.
    let typ = log.pop().unwrap();
    assert_eq!(typ["art"], "fehlertyp");
    assert_eq!(typ["typ"], "konzept");
    assert_eq!(typ["quelle"], "fehlbild");
    let versuch = log.pop().unwrap();
    assert_eq!(versuch["art"], "versuch");
    assert_eq!(versuch["fehlbild"], 1);
    assert_eq!(versuch["sicherheit"], 40);
}

#[test]
fn a_refused_action_changes_nothing() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    l.aktion(Aktion::Weiter, s(1)).unwrap();
    l.aktion(Aktion::Ueberspringen, s(1)).unwrap();
    let vorher = sitzungs_log(&vault).len();
    let fehler = l.aktion(Aktion::Hinweis, s(2)).unwrap_err();
    assert!(matches!(fehler, AblaufFehler::TorZu));
    assert_eq!(sitzungs_log(&vault).len(), vorher);
    // After „Weiß ich nicht“ the hint ladder opens.
    l.aktion(Aktion::WeissNicht, s(3)).unwrap();
    let stand = l.aktion(Aktion::Hinweis, s(4)).unwrap();
    assert_eq!(stand.ansicht.schritte.last().unwrap().hinweise.len(), 1);
}

#[test]
fn h_glows_after_90_seconds_without_input_in_a_step_with_hints() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap();
    let stand = l.aktion(Aktion::Ueberspringen, s(10)).unwrap(); // s-ansatz
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(
        stand.naechste_uhr_ms,
        Some(90_000),
        "the step starts its own clock"
    );

    let stand = l.aktion(Aktion::Uhr, s(99)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(stand.naechste_uhr_ms, Some(1_000));
    let stand = l.aktion(Aktion::Uhr, s(100)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::HLeuchten);

    // Typing makes it fade and restarts the 90 s.
    let stand = l.aktion(Aktion::Eingabe, s(101)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(stand.naechste_uhr_ms, Some(90_000));
}

#[test]
fn paper_stops_the_clock() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap();
    l.aktion(Aktion::Ueberspringen, s(0)).unwrap();
    let stand = l.aktion(Aktion::Papier { an: true }, s(30)).unwrap();
    assert!(stand.papier);
    assert_eq!(stand.naechste_uhr_ms, None);
    let stand = l.aktion(Aktion::Uhr, s(600)).unwrap();
    assert_eq!(
        stand.hilfe,
        Hilfe::Nichts,
        "ten minutes on paper are no hanging"
    );
    let stand = l.aktion(Aktion::Papier { an: false }, s(600)).unwrap();
    assert_eq!(
        stand.naechste_uhr_ms,
        Some(60_000),
        "30 s were already used"
    );
    // Paper mode is no learning event: nothing in the log.
    assert!(sitzungs_log(&vault).iter().all(|e| e["art"] != "papier"));
}

#[test]
fn no_glow_where_there_is_no_help() {
    let (_d, vault) = vault();
    let (mut l, stand) = starte(&vault, None);
    assert_eq!(stand.naechste_uhr_ms, None, "introduction");
    let stand = l.aktion(Aktion::Weiter, s(0)).unwrap(); // s-wette: no hints
    let stand2 = l.aktion(Aktion::Uhr, s(500)).unwrap();
    assert_eq!(stand.naechste_uhr_ms, None);
    assert_eq!(stand2.hilfe, Hilfe::Nichts);
}

#[test]
fn a_bet_hands_out_its_number_for_the_timer() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    let stand = l.aktion(Aktion::Weiter, s(0)).unwrap();
    assert!(stand.ansicht.wette_aktiv);
    assert!(l
        .aktion(aktion(json!({"art": "wetten", "wahl": "2"})), s(4))
        .is_err());
    let stand = l
        .aktion(aktion(json!({"art": "wetten", "wahl": 2})), s(5))
        .unwrap();
    let nr = stand.wette_nr.unwrap();
    let typen: Vec<String> = stand
        .nachrichten
        .iter()
        .map(|n| {
            serde_json::to_value(n).unwrap()["typ"]
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
    assert_eq!(typen, ["preset", "sperre"]);
    let stand = l
        .aktion(
            aktion(json!({"art": "messwert", "name": "T", "wert": 6.3, "nr": nr})),
            s(6),
        )
        .unwrap();
    assert!(!stand.ansicht.wette_aktiv);
    let letztes = sitzungs_log(&vault).pop().unwrap();
    assert_eq!(letztes["art"], "wette");
    assert_eq!(letztes["richtig"], true);
}

#[test]
fn a_number_bet_takes_the_unit_of_the_quantity_from_the_applet() {
    let (_d, vault) = vault();
    let pfad = objekte::find(&vault, LEKTION.parse().unwrap())
        .unwrap()
        .unwrap()
        .path;
    let text = std::fs::read_to_string(&pfad).unwrap();
    let (vor, rest) = text.split_once("regel: bereich").unwrap();
    let (_, nach) = rest.split_once("```").unwrap();
    let zahl = format!("{vor}regel: zahl\ntoleranz: 10%\n```{nach}");
    std::fs::write(&pfad, zahl).unwrap();
    let (mut l, _) = starte(&vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap();
    let stand = l
        .aktion(aktion(json!({"art": "wetten", "wahl": "6300 ms"})), s(5))
        .unwrap();
    let nr = stand.wette_nr.unwrap();
    l.aktion(
        aktion(json!({"art": "messwert", "name": "T", "wert": 6.3, "nr": nr})),
        s(6),
    )
    .unwrap();
    let letztes = sitzungs_log(&vault).pop().unwrap();
    assert_eq!(letztes["art"], "wette");
    assert!((letztes["wahl"].as_f64().unwrap() - 6.3).abs() < 1e-12);
    assert_eq!(letztes["richtig"], true);
}

#[test]
fn applet_sources_only_from_valid_keys_with_code() {
    let (_d, vault) = vault();
    assert_eq!(applet_quelle(&vault, "../vault.json").unwrap(), None);
    assert_eq!(applet_quelle(&vault, "").unwrap(), None);
    // The example applet has only meta.json.
    assert_eq!(applet_quelle(&vault, "test-feder").unwrap(), None);
    let code = vault.path("applets").join("test-feder").join("applet.js");
    std::fs::write(&code, "Kit.start({});\n").unwrap();
    let quelle = applet_quelle(&vault, "test-feder").unwrap().unwrap();
    assert_eq!(quelle.code, code);
    assert_eq!(quelle.meta["key"], "test-feder");
}

#[test]
fn a_restarted_caller_clock_does_not_freeze_the_help_clock() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap();
    l.aktion(Aktion::Ueberspringen, s(3_000)).unwrap(); // s-ansatz
    l.aktion(Aktion::Eingabe, s(3_600)).unwrap();

    // F5 reloads the webview: `performance.now()` starts again near 0, the
    // session in the core lives on. The reload gap counts as no time.
    let stand = l.aktion(Aktion::Uhr, s(2)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(stand.naechste_uhr_ms, Some(90_000));
    let stand = l.aktion(Aktion::Uhr, s(91)).unwrap();
    assert_eq!(stand.naechste_uhr_ms, Some(1_000));
    let stand = l.aktion(Aktion::Uhr, s(92)).unwrap();
    assert_eq!(
        stand.hilfe,
        Hilfe::HLeuchten,
        "90 s after the last input on the new clock"
    );

    // A second restart works the same way.
    let stand = l.aktion(Aktion::Eingabe, s(1)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    let stand = l.aktion(Aktion::Uhr, s(91)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::HLeuchten);
}

#[test]
fn times_from_the_caller_are_clamped() {
    assert_eq!(zeit(f64::NAN), Duration::ZERO);
    assert_eq!(zeit(-5.0), Duration::ZERO);
    assert_eq!(zeit(1500.0), Duration::from_millis(1500));
}

#[test]
fn a_reloaded_applet_gets_scene_and_lock_again() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    let erst = l.aktion(Aktion::Weiter, s(0)).unwrap();
    assert_eq!(erst.nachrichten.len(), 2, "scene and lock");
    let neu = l
        .aktion(aktion(json!({"art": "applet_neu"})), s(1))
        .unwrap();
    let typen: Vec<String> = neu
        .nachrichten
        .iter()
        .map(|n| {
            serde_json::to_value(n).unwrap()["typ"]
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
    assert_eq!(typen, ["ausblenden", "szene", "sperre"]);
}

#[test]
fn a_measuring_bet_keeps_its_number_until_it_is_decided() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    let stand = l.aktion(Aktion::Weiter, s(0)).unwrap();
    assert_eq!(stand.wette_nr, None, "placed, not yet measuring");
    let nr = l
        .aktion(Aktion::Wetten { wahl: 2.into() }, s(1))
        .unwrap()
        .wette_nr;
    assert!(nr.is_some());
    // Coming back to the view: the new front end must still be able to time out.
    assert_eq!(l.aktion(Aktion::AppletNeu, s(2)).unwrap().wette_nr, nr);
    assert_eq!(l.aktion(Aktion::Uhr, s(3)).unwrap().wette_nr, nr);
    let stand = l
        .aktion(Aktion::WetteZeitlimit { nr: nr.unwrap() }, s(6))
        .unwrap();
    assert_eq!(stand.wette_nr, None);
    assert!(stand.ansicht.weiter_moeglich);
}

#[test]
fn two_esc_in_a_row_reach_the_haenger_line_across_steps() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap(); // s-wette
    let eins = l.aktion(Aktion::Ueberspringen, s(1)).unwrap(); // s-ansatz
    assert_eq!(eins.hilfe, Hilfe::Nichts);
    let zwei = l.aktion(Aktion::Ueberspringen, s(2)).unwrap(); // s-periode
    assert_eq!(zwei.ansicht.schritte.last().unwrap().id, "s-periode");
    assert_eq!(zwei.hilfe, Hilfe::HaengerZeile);
}

#[test]
fn moving_on_normally_starts_the_esc_count_over() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap(); // s-wette
    l.aktion(Aktion::Ueberspringen, s(1)).unwrap(); // s-ansatz, one Esc
    assert_eq!(l.haenger.esc_anzahl(), 1);
    l.aktion(Aktion::WeissNicht, s(2)).unwrap();
    assert_eq!(l.haenger.esc_anzahl(), 1, "same step, count stays");
    let stand = l.aktion(Aktion::Weiter, s(3)).unwrap(); // s-periode
    assert_eq!(stand.ansicht.schritte.last().unwrap().id, "s-periode");
    assert_eq!(l.haenger.esc_anzahl(), 0, "count starts over");
    assert_eq!(stand.hilfe, Hilfe::Nichts);
}

// --- Haenger line (K6) -----------------------------------------------------

fn haenger_log(vault: &Vault) -> Vec<Value> {
    sitzungs_log(vault)
        .into_iter()
        .filter(|e| e["art"] == "haenger")
        .collect()
}

fn arten_ab(vault: &Vault, ab: usize) -> Vec<Value> {
    sitzungs_log(vault)[ab..]
        .iter()
        .map(|e| e["art"].clone())
        .collect()
}

/// At `s-ansatz` with the thinking field focused since second 1.
fn im_ansatz(vault: &Vault) -> Lernsitzung {
    let (mut l, _) = starte(vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap(); // s-wette
    l.aktion(Aktion::Ueberspringen, s(0)).unwrap(); // s-ansatz, one Esc
    l.aktion(Aktion::Denkfeld { fokus: true }, s(1)).unwrap();
    l
}

/// At `s-periode` with the line showing after two `Esc`.
fn nach_zwei_esc(vault: &Vault) -> Lernsitzung {
    let (mut l, _) = starte(vault, None);
    l.aktion(Aktion::Weiter, s(0)).unwrap();
    l.aktion(Aktion::Ueberspringen, s(1)).unwrap();
    let stand = l.aktion(Aktion::Ueberspringen, s(2)).unwrap();
    assert_eq!(stand.ansicht.schritte.last().unwrap().id, "s-periode");
    assert_eq!(stand.hilfe, Hilfe::HaengerZeile);
    l
}

#[test]
fn haenger_actions_arrive_as_json() {
    assert_eq!(
        aktion(json!({"art": "haenger_wahl", "wahl": "kleiner_machen"})),
        Aktion::HaengerWahl {
            wahl: Wahl::KleinerMachen
        }
    );
    assert_eq!(
        aktion(json!({"art": "haenger_wahl", "wahl": "parken"})),
        Aktion::HaengerWahl { wahl: Wahl::Parken }
    );
    assert_eq!(
        aktion(json!({"art": "haenger_wahl", "wahl": "pause"})),
        Aktion::HaengerWahl { wahl: Wahl::Pause }
    );
    assert_eq!(aktion(json!({"art": "haenger_weg"})), Aktion::HaengerWeg);
    assert_eq!(aktion(json!({"art": "pause_ende"})), Aktion::PauseEnde);
    let falsch = json!({"art": "haenger_wahl", "wahl": "aufgeben"});
    assert!(serde_json::from_value::<Aktion>(falsch).is_err());
}

#[test]
fn the_line_appears_after_four_focused_minutes() {
    let (_d, vault) = vault();
    let mut l = im_ansatz(&vault);
    // Typing keeps H quiet, so only the line can show.
    for t in (60..241).step_by(60) {
        l.aktion(Aktion::Eingabe, s(t)).unwrap();
    }
    assert_eq!(l.aktion(Aktion::Uhr, s(240)).unwrap().hilfe, Hilfe::Nichts);
    assert_eq!(
        l.aktion(Aktion::Uhr, s(241)).unwrap().hilfe,
        Hilfe::HaengerZeile
    );
}

#[test]
fn kleiner_machen_before_the_gate_is_dont_know_plus_the_first_hint() {
    let (_d, vault) = vault();
    let mut l = im_ansatz(&vault);
    assert_eq!(
        l.aktion(Aktion::Uhr, s(241)).unwrap().hilfe,
        Hilfe::HaengerZeile
    );
    let vorher = sitzungs_log(&vault).len();
    let stand = l
        .aktion(
            Aktion::HaengerWahl {
                wahl: Wahl::KleinerMachen,
            },
            s(242),
        )
        .unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    let schritt = stand.ansicht.schritte.last().unwrap();
    assert_eq!(schritt.id, "s-ansatz", "the step stays");
    assert_eq!(schritt.hinweise.len(), 1);
    assert!(schritt.versuch_moeglich, "an own answer is still welcome");

    let log = sitzungs_log(&vault);
    assert_eq!(
        arten_ab(&vault, vorher),
        [json!("haenger"), json!("versuch"), json!("hinweis")]
    );
    assert_eq!(log[vorher + 1]["weiss_nicht"], true);
    assert_eq!(log[vorher + 2]["stufe"], 1);
    let h = haenger_log(&vault);
    assert_eq!(h.len(), 1);
    assert_eq!(h[0]["wahl"], "kleiner_machen");
    assert_eq!(h[0]["ausloeser"], "zeit");
    assert_eq!(h[0]["schritt"], "s-ansatz");
    assert_eq!(h[0]["sitzung"], stand.sitzung.as_str());
}

#[test]
fn kleiner_machen_after_the_gate_opens_the_next_hint_only() {
    let (_d, vault) = vault();
    let mut l = im_ansatz(&vault);
    l.aktion(Aktion::WeissNicht, s(2)).unwrap();
    l.aktion(Aktion::Hinweis, s(3)).unwrap();
    let vorher = sitzungs_log(&vault).len();
    let stand = l
        .aktion(
            Aktion::HaengerWahl {
                wahl: Wahl::KleinerMachen,
            },
            s(4),
        )
        .unwrap();
    assert_eq!(stand.ansicht.schritte.last().unwrap().hinweise.len(), 2);
    assert_eq!(
        arten_ab(&vault, vorher),
        [json!("haenger"), json!("hinweis")]
    );
    assert_eq!(haenger_log(&vault)[0]["ausloeser"], "direkt");
}

#[test]
fn kleiner_machen_without_a_hint_left_is_refused_and_writes_nothing() {
    let (_d, vault) = vault();
    let mut l = im_ansatz(&vault);
    l.aktion(Aktion::WeissNicht, s(2)).unwrap();
    assert!(l.aktion(Aktion::Uhr, s(2)).unwrap().kleiner_moeglich);
    for t in 3..6 {
        l.aktion(Aktion::Hinweis, s(t)).unwrap();
    }
    assert!(!l.aktion(Aktion::Uhr, s(6)).unwrap().kleiner_moeglich);
    let vorher = sitzungs_log(&vault).len();
    let fehler = l
        .aktion(
            Aktion::HaengerWahl {
                wahl: Wahl::KleinerMachen,
            },
            s(7),
        )
        .unwrap_err();
    assert!(fehler.to_string().contains("Parken"), "{fehler}");
    assert_eq!(sitzungs_log(&vault).len(), vorher);
}

#[test]
fn parken_leaves_the_step_open_and_is_no_esc() {
    let (_d, vault) = vault();
    let mut l = nach_zwei_esc(&vault);
    let vorher = sitzungs_log(&vault).len();
    let stand = l
        .aktion(Aktion::HaengerWahl { wahl: Wahl::Parken }, s(3))
        .unwrap();
    assert_eq!(stand.ansicht.schritte.last().unwrap().id, "s-auswahl");
    // Parking does not add to the Esc count: the next step starts calm.
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(l.haenger.esc_anzahl(), 0);
    // No attempt in `s-periode`, so leaving it writes no grade: only the
    // choice and the next step.
    assert_eq!(
        arten_ab(&vault, vorher),
        [json!("haenger"), json!("schritt")]
    );
    assert_eq!(sitzungs_log(&vault)[vorher + 1]["schritt"], "s-auswahl");
    let h = &haenger_log(&vault)[0];
    assert_eq!(h["wahl"], "parken");
    assert_eq!(h["ausloeser"], "esc");
    assert_eq!(h["schritt"], "s-periode");
}

#[test]
fn pause_stops_the_clocks_until_it_ends() {
    let (_d, vault) = vault();
    let mut l = nach_zwei_esc(&vault);
    let stand = l
        .aktion(Aktion::HaengerWahl { wahl: Wahl::Pause }, s(3))
        .unwrap();
    assert!(stand.pause);
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(stand.naechste_uhr_ms, None);
    assert_eq!(stand.ansicht.schritte.last().unwrap().id, "s-periode");
    let stand = l.aktion(Aktion::Uhr, s(100_000)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    let h = haenger_log(&vault);
    assert_eq!(h.len(), 1);
    assert_eq!(h[0]["wahl"], "pause");

    let stand = l.aktion(Aktion::PauseEnde, s(100_000)).unwrap();
    assert!(!stand.pause);
    // The break counted as no time: H glows 90 s after it, not at once.
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(stand.naechste_uhr_ms, Some(90_000));
    assert_eq!(
        haenger_log(&vault).len(),
        1,
        "ending the break is no choice"
    );
}

#[test]
fn a_break_outlasts_a_step_change() {
    let (_d, vault) = vault();
    let mut l = nach_zwei_esc(&vault);
    l.aktion(Aktion::HaengerWahl { wahl: Wahl::Pause }, s(3))
        .unwrap();
    let stand = l.aktion(Aktion::Ueberspringen, s(4)).unwrap();
    assert!(stand.pause);
    assert_eq!(stand.naechste_uhr_ms, None);
}

#[test]
fn dismissing_the_line_writes_nothing_and_stays_in_the_step() {
    let (_d, vault) = vault();
    let mut l = nach_zwei_esc(&vault);
    let vorher = sitzungs_log(&vault).len();
    let stand = l.aktion(Aktion::HaengerWeg, s(3)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(stand.ansicht.schritte.last().unwrap().id, "s-periode");
    assert_eq!(sitzungs_log(&vault).len(), vorher);
    // Dismissing without a visible line changes nothing either.
    let stand = l.aktion(Aktion::HaengerWeg, s(4)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts);
    assert_eq!(sitzungs_log(&vault).len(), vorher);
}

#[test]
fn a_choice_outside_a_step_is_refused_and_writes_nothing() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, None);
    let vorher = sitzungs_log(&vault).len();
    for wahl in [Wahl::KleinerMachen, Wahl::Parken, Wahl::Pause] {
        assert!(l.aktion(Aktion::HaengerWahl { wahl }, s(1)).is_err());
    }
    assert_eq!(sitzungs_log(&vault).len(), vorher);
    assert!(!l.aktion(Aktion::Uhr, s(2)).unwrap().pause);
}

#[test]
fn a_failed_write_keeps_the_line_for_another_try() {
    let (_d, vault) = vault();
    let mut l = nach_zwei_esc(&vault);
    // A directory in place of the log file makes every append fail, also as root.
    let ordner = vault.path("sitzungen");
    let dateien: Vec<_> = std::fs::read_dir(&ordner)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        .collect();
    assert_eq!(dateien.len(), 1);
    std::fs::rename(&dateien[0], ordner.join("weg")).unwrap();
    std::fs::create_dir(&dateien[0]).unwrap();
    for wahl in [Wahl::KleinerMachen, Wahl::Parken, Wahl::Pause] {
        assert!(l.aktion(Aktion::HaengerWahl { wahl }, s(3)).is_err());
        let stand = l.aktion(Aktion::Uhr, s(3)).unwrap();
        assert_eq!(stand.hilfe, Hilfe::HaengerZeile, "{wahl:?}");
        assert!(!stand.pause);
        assert_eq!(stand.ansicht.schritte.last().unwrap().id, "s-periode");
    }
}

/// At `s-auswahl`, a question without hints, started there directly.
fn in_der_auswahl(vault: &Vault, ab: &str) -> (Lernsitzung, Stand) {
    let id = LEKTION.parse().unwrap();
    Lernsitzung::starte_ab(vault, id, None, Some(ab), s(0)).unwrap()
}

fn ohne_hinweise(stand: &Stand) {
    let schritt = stand.ansicht.schritte.last().unwrap();
    assert_eq!(schritt.id, "s-auswahl");
    assert_eq!(schritt.hinweis_stufen, 0);
    assert!(schritt.versuch_moeglich);
    assert!(!stand.kleiner_moeglich);
}

#[test]
fn the_line_appears_after_four_minutes_also_without_hints() {
    let (_d, vault) = vault();
    let (mut l, stand) = in_der_auswahl(&vault, "s-auswahl");
    ohne_hinweise(&stand);
    l.aktion(Aktion::Denkfeld { fokus: true }, s(1)).unwrap();
    let stand = l.aktion(Aktion::Uhr, s(100)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::Nichts, "no glowing H without a hint");
    assert_eq!(l.aktion(Aktion::Uhr, s(240)).unwrap().hilfe, Hilfe::Nichts);
    let stand = l.aktion(Aktion::Uhr, s(241)).unwrap();
    assert_eq!(stand.hilfe, Hilfe::HaengerZeile);
    ohne_hinweise(&stand);
    // „Kleiner machen“ is refused, „Parken“ still leads out.
    let wahl = Wahl::KleinerMachen;
    assert!(l.aktion(Aktion::HaengerWahl { wahl }, s(242)).is_err());
    let wahl = Wahl::Parken;
    let stand = l.aktion(Aktion::HaengerWahl { wahl }, s(243)).unwrap();
    assert_eq!(stand.ansicht.phase, Phase::Kernaussage);
    assert!(stand
        .ansicht
        .schritte
        .iter()
        .all(|schritt| schritt.id != "s-abschluss"));
}

#[test]
fn two_esc_reach_the_line_also_in_a_step_without_hints() {
    let (_d, vault) = vault();
    let (mut l, _) = in_der_auswahl(&vault, "s-ansatz");
    l.aktion(Aktion::Ueberspringen, s(1)).unwrap(); // s-periode
    let stand = l.aktion(Aktion::Ueberspringen, s(2)).unwrap(); // s-auswahl
    ohne_hinweise(&stand);
    assert_eq!(stand.hilfe, Hilfe::HaengerZeile);
}

#[test]
fn starting_at_a_step_passes_the_earlier_ones_like_esc() {
    let (_d, vault) = vault();
    let id = LEKTION.parse().unwrap();
    let (l, stand) = Lernsitzung::starte_ab(&vault, id, None, Some("s-periode"), s(0)).unwrap();
    assert_eq!(stand.ansicht.phase, Phase::Schritt);
    let ids: Vec<&str> = stand
        .ansicht
        .schritte
        .iter()
        .map(|s| s.id.as_str())
        .collect();
    assert_eq!(ids, ["s-wette", "s-ansatz", "s-periode"]);
    // Both scenes go out, in order, so the applet ends up as after a normal run.
    let szenen = stand
        .nachrichten
        .iter()
        .filter(|n| serde_json::to_value(n).unwrap()["typ"] == "szene")
        .count();
    assert_eq!(szenen, 2);
    // Esc without an attempt logs nothing but the revealed steps: no grade, no penalty.
    let arten: Vec<String> = sitzungs_log(&vault)
        .iter()
        .map(|e| e["art"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(arten, ["start", "schritt", "schritt", "schritt"]);
    // These Esc presses were not the learner's: the haenger count starts at zero.
    assert_eq!(l.haenger.esc_anzahl(), 0);
    assert_eq!(stand.hilfe, Hilfe::Nichts);
}

#[test]
fn an_unknown_start_step_starts_at_the_beginning() {
    let (_d, vault) = vault();
    let id = LEKTION.parse().unwrap();
    let (_l, stand) = Lernsitzung::starte_ab(&vault, id, None, Some("s-weg"), s(0)).unwrap();
    assert_eq!(stand.ansicht.phase, Phase::Einleitung);
}

fn schreibe_log(vault: &Vault, ordner: &str, zeilen: &[serde_json::Value]) {
    let dir = vault.path(ordner);
    std::fs::create_dir_all(&dir).unwrap();
    let text: String = zeilen.iter().map(|z| format!("{z}\n")).collect();
    std::fs::write(dir.join("test-2026-11.jsonl"), text).unwrap();
}

fn beispiel_lektion(vault: &Vault) -> LektionKurz {
    lektionen(vault).unwrap().remove(0)
}

#[test]
fn a_lesson_without_events_is_not_worked_on() {
    let (_d, vault) = vault();
    let l = beispiel_lektion(&vault);
    assert!(!l.begonnen);
    assert_eq!(l.zuletzt, None);
}

#[test]
fn a_learning_start_marks_the_lesson_as_worked_on() {
    let (_d, vault) = vault();
    schreibe_log(
        &vault,
        "sitzungen",
        &[
            json!({"art": "start", "geraet": "test", "lektion": LEKTION, "modus": "lern", "sitzung": "S1", "t": "2026-11-02T18:04:11+01:00"}),
            // Broken lines are tolerated.
            json!({"art": "start", "lektion": LEKTION, "modus": "lern", "t": "kaputt"}),
        ],
    );
    let l = beispiel_lektion(&vault);
    assert!(l.begonnen);
    assert_eq!(l.zuletzt.as_deref(), Some("2026-11-02T18:04:11+01:00"));
}

#[test]
fn a_real_start_through_the_core_counts() {
    let (_d, vault) = vault();
    let _ = starte(&vault, None);
    let l = beispiel_lektion(&vault);
    assert!(l.begonnen);
    assert!(l.zuletzt.is_some());
}

#[test]
fn progress_alone_marks_the_lesson_as_worked_on() {
    let (_d, vault) = vault();
    schreibe_log(
        &vault,
        "fortschritt",
        &[
            json!({"art": "stufe", "geraet": "test", "grund": "test", "objekt": LEKTION, "stufe": "H", "t": "2026-11-03T09:00:00+01:00"}),
        ],
    );
    let l = beispiel_lektion(&vault);
    assert!(l.begonnen);
    assert_eq!(l.zuletzt.as_deref(), Some("2026-11-03T09:00:00+01:00"));
    assert_eq!(l.stufe, Stufe::H);
}

#[test]
fn a_stress_test_without_a_stage_does_not_count() {
    let (_d, vault) = vault();
    schreibe_log(
        &vault,
        "fortschritt",
        &[
            json!({"art": "belastungsprobe", "bestanden": true, "geraet": "test", "objekt": LEKTION, "t": "2026-11-03T09:00:00+01:00"}),
        ],
    );
    let l = beispiel_lektion(&vault);
    assert!(!l.begonnen, "fortschritt::stand ignores it as well");
    assert_eq!(l.zuletzt, None);
}

#[test]
fn only_learning_starts_count() {
    let (_d, vault) = vault();
    schreibe_log(
        &vault,
        "sitzungen",
        &[
            json!({"art": "start", "geraet": "test", "lektion": LEKTION, "modus": "probe", "sitzung": "S1", "t": "2026-11-02T18:04:11+01:00"}),
            json!({"art": "start", "geraet": "test", "lektion": LEKTION, "modus": "bau", "sitzung": "S2", "t": "2026-11-02T19:04:11+01:00"}),
            json!({"art": "versuch", "geraet": "test", "lektion": LEKTION, "sitzung": "S3", "t": "2026-11-02T20:04:11+01:00", "text": "x"}),
        ],
    );
    let l = beispiel_lektion(&vault);
    assert!(!l.begonnen);
    assert_eq!(l.zuletzt, None);
}

/// Claude.ai read `bearbeitet: true` as "done today" (6. 11.). Begun and finished are two fields,
/// and the step is the one "Heute" names.
#[test]
fn a_begun_lesson_is_not_finished_and_knows_its_step() {
    let (_d, vault) = vault();
    let start = json!({"art": "start", "geraet": "test", "lektion": LEKTION, "modus": "lern", "sitzung": "S1", "t": "2026-11-02T18:00:00+01:00"});
    let schritt = |s: &str, t: &str| json!({"art": "schritt", "geraet": "test", "lektion": LEKTION, "schritt": s, "sitzung": "S1", "t": t});
    let mut zeilen = vec![
        start,
        schritt("s-wette", "2026-11-02T18:01:00+01:00"),
        schritt("s-ansatz", "2026-11-02T18:02:00+01:00"),
    ];
    schreibe_log(&vault, "sitzungen", &zeilen);
    let l = beispiel_lektion(&vault);
    assert!(l.begonnen && !l.abgeschlossen);
    let events = crate::log::read_all(&vault.path("sitzungen"))
        .unwrap()
        .events;
    assert_eq!(
        crate::heute::bei_schritt(&vault, &events, LEKTION),
        Some((2, 5))
    );

    zeilen.push(json!({"art": "ende", "geraet": "test", "grund": "fertig", "lektion": LEKTION, "sitzung": "S1", "t": "2026-11-02T18:09:00+01:00"}));
    schreibe_log(&vault, "sitzungen", &zeilen);
    let l = beispiel_lektion(&vault);
    assert!(l.begonnen && l.abgeschlossen);
    let events = crate::log::read_all(&vault.path("sitzungen"))
        .unwrap()
        .events;
    assert_eq!(crate::heute::bei_schritt(&vault, &events, LEKTION), None);
}

#[test]
fn zuletzt_is_the_later_event_across_logs_and_offsets() {
    let (_d, vault) = vault();
    // 17:30 UTC: later than the start at 17:04 UTC, although the text sorts earlier.
    schreibe_log(
        &vault,
        "sitzungen",
        &[
            json!({"art": "start", "geraet": "test", "lektion": LEKTION, "modus": "lern", "sitzung": "S1", "t": "2026-11-02T18:04:11+01:00"}),
        ],
    );
    schreibe_log(
        &vault,
        "fortschritt",
        &[
            json!({"art": "stufe", "geraet": "test", "grund": "test", "objekt": LEKTION, "stufe": "C", "t": "2026-11-02T17:30:00+00:00"}),
        ],
    );
    let l = beispiel_lektion(&vault);
    assert_eq!(l.zuletzt.as_deref(), Some("2026-11-02T17:30:00+00:00"));

    // A later learning start wins again.
    let dir = vault.path("sitzungen");
    let mut text = std::fs::read_to_string(dir.join("test-2026-11.jsonl")).unwrap();
    text.push_str(&format!(
        "{}\n",
        json!({"art": "start", "geraet": "test", "lektion": LEKTION, "modus": "lern", "sitzung": "S2", "t": "2026-11-04T08:00:00+01:00"})
    ));
    std::fs::write(dir.join("test-2026-11.jsonl"), text).unwrap();
    let l = beispiel_lektion(&vault);
    assert_eq!(l.zuletzt.as_deref(), Some("2026-11-04T08:00:00+01:00"));
}

/// One run of s-ansatz in the example vault: the given answers, then abort.
fn ansatz_runde(vault: &Vault, antworten: &[&str]) -> Stand {
    let (mut l, _) = starte(vault, Some(Stufe::C));
    l.aktion(Aktion::Weiter, s(1)).unwrap();
    l.aktion(Aktion::Ueberspringen, s(2)).unwrap();
    let mut stand = None;
    for a in antworten {
        stand = Some(
            l.aktion(aktion(json!({"art": "versuch", "text": a})), s(3))
                .unwrap(),
        );
    }
    l.aktion(Aktion::Abbruch, s(4)).unwrap();
    stand.unwrap()
}

fn pflicht_jetzt(vault: &Vault) -> Vec<char> {
    fehlertypen::lage_im_vault(vault, chrono::Local::now().fixed_offset())
        .unwrap()
        .pflicht
        .into_iter()
        .map(|c| c.buchstabe())
        .collect()
}

#[test]
fn error_types_make_a_check_mandatory_until_three_clean_runs() {
    let (_d, vault) = vault();
    let falsch_dann_richtig = ["2 sqrt(D/m)", "sqrt(D/m)"];

    let stand = ansatz_runde(&vault, &falsch_dann_richtig);
    let schritt = stand.ansicht.schritte.last().unwrap();
    assert_eq!(
        schritt.fehler_satz.as_deref(),
        Some("Faktor/Vorzeichen – prüf beim nächsten Mal V.")
    );
    let lage = fehlertypen::lage_im_vault(&vault, chrono::Local::now().fixed_offset()).unwrap();
    assert_eq!(lage.anzahl(Fehlertyp::Faktor), 1);
    assert!(pflicht_jetzt(&vault).is_empty());

    let stand = ansatz_runde(&vault, &falsch_dann_richtig);
    let schritt = stand.ansicht.schritte.last().unwrap();
    assert_eq!(
        schritt.fehler_satz.as_deref(),
        Some("Wieder Faktor/Vorzeichen – prüf beim nächsten Mal V.")
    );
    assert_eq!(pflicht_jetzt(&vault), ['V']);

    for runde in 0..3 {
        let stand = ansatz_runde(&vault, &["sqrt(D/m)"]);
        let schritt = stand.ansicht.schritte.last().unwrap();
        assert!(
            schritt
                .checks
                .iter()
                .any(|c| c.buchstabe == 'V' && c.pflicht),
            "round {runde}: V is still mandatory"
        );
    }
    assert!(
        pflicht_jetzt(&vault).is_empty(),
        "released after 3 clean runs"
    );
    let checks: Vec<Value> = sitzungs_log(&vault)
        .into_iter()
        .filter(|e| e["art"] == "check")
        .collect();
    assert_eq!(checks.len(), 4, "one unclean, three clean: {checks:?}");
}

#[test]
fn woran_lag_es_comes_as_json_and_can_be_dropped() {
    let (_d, vault) = vault();
    let (mut l, _) = starte(&vault, Some(Stufe::C));
    l.aktion(Aktion::Weiter, s(1)).unwrap();
    for _ in 0..3 {
        l.aktion(Aktion::Ueberspringen, s(2)).unwrap(); // up to s-auswahl
    }
    // No Fehlbild matches [0, 2].
    l.aktion(aktion(json!({"art": "auswahl", "wahl": [0, 2]})), s(3))
        .unwrap();
    let stand = l.aktion(Aktion::Loesung, s(4)).unwrap();
    assert!(stand.ansicht.schritte.last().unwrap().woran_frage);
    let vorher = sitzungs_log(&vault).len();
    let stand = l
        .aktion(aktion(json!({"art": "fehlertyp_weg"})), s(5))
        .unwrap();
    assert!(!stand.ansicht.schritte.last().unwrap().woran_frage);
    assert_eq!(sitzungs_log(&vault).len(), vorher, "Esc logs nothing");

    let (mut l, _) = starte(&vault, Some(Stufe::C));
    l.aktion(Aktion::Weiter, s(1)).unwrap();
    for _ in 0..3 {
        l.aktion(Aktion::Ueberspringen, s(2)).unwrap(); // up to s-auswahl
    }
    // No Fehlbild matches [0, 2].
    l.aktion(aktion(json!({"art": "auswahl", "wahl": [0, 2]})), s(3))
        .unwrap();
    l.aktion(Aktion::Loesung, s(4)).unwrap();
    l.aktion(aktion(json!({"art": "fehlertyp", "typ": "modell"})), s(5))
        .unwrap();
    let letztes = sitzungs_log(&vault).pop().unwrap();
    assert_eq!(letztes["art"], "fehlertyp");
    assert_eq!(letztes["typ"], "modell");
    assert_eq!(letztes["quelle"], "frage");
}

#[test]
fn only_prerequisites_that_do_not_sit_are_offered_before_the_start() {
    const SITZT: &str = "01M61H2CXWNDKDPCMWBTHB7E1W";
    const OFFEN: &str = "01M61H2D2M8Z9H78PY1GW8TQPM";
    let (_dir, vault) = vault();
    let id: Id = LEKTION.parse().unwrap();
    let jetzt = chrono::DateTime::parse_from_rfc3339("2026-11-06T12:00:00+01:00").unwrap();
    assert!(unsichere_voraussetzungen(&vault, id, jetzt)
        .unwrap()
        .is_empty());

    let pfad = objekte::find(&vault, id).unwrap().unwrap().path;
    let text = std::fs::read_to_string(&pfad).unwrap().replacen(
        "ki: geprueft",
        &format!("ki: geprueft\nvoraussetzungen: [{SITZT}, {OFFEN}]"),
        1,
    );
    std::fs::write(&pfad, text).unwrap();
    // Six passed stress tests on six days: the first node sits.
    for tag in 1..=6 {
        let t = format!("2026-11-0{tag}T10:00:00+01:00");
        let e = json!({"art": "belastungsprobe", "objekt": SITZT, "bestanden": true, "t": t});
        log::append(
            &vault.path("fortschritt"),
            "test",
            e.as_object().unwrap().clone(),
        )
        .unwrap();
    }

    let v = unsichere_voraussetzungen(&vault, id, jetzt).unwrap();
    assert_eq!(v.len(), 1, "{v:#?}");
    assert_eq!(v[0].knoten, OFFEN);
    assert_eq!(v[0].koennen, Koennen::Kaum);
    assert!(v[0].aussage.is_some());
}

#[test]
fn a_task_of_an_exam_kept_back_is_listed_without_its_title() {
    let (_d, vault) = vault();
    assert!(!beispiel_lektion(&vault).verdeckt);
    let ordner = vault.path("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    let p = Id::new();
    std::fs::write(
        ordner.join(format!("{p}-p.md")),
        format!(
            "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\nunberuehrt: true\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {LEKTION}\n---\n"
        ),
    )
    .unwrap();
    let l = beispiel_lektion(&vault);
    assert!(l.verdeckt);
    assert_eq!(l.titel, VERDECKT_TITEL);
    assert_eq!(l.id, LEKTION);
}

#[test]
fn starting_a_task_of_an_exam_kept_back_is_refused() {
    let (_d, vault) = vault();
    let ordner = vault.path("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    let p = Id::new();
    std::fs::write(
        ordner.join(format!("{p}-p.md")),
        format!(
            "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\nunberuehrt: true\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {LEKTION}\n---\n"
        ),
    )
    .unwrap();
    let id: Id = LEKTION.parse().unwrap();
    let err = Lernsitzung::starte(&vault, id, None, s(0)).err().unwrap();
    assert!(
        err.to_string().contains("zurückgehaltenen Prüfung"),
        "{err}"
    );
    assert!(Lernsitzung::starte_sprung(&vault, id, "s-ansatz", s(0)).is_err());
    assert!(sitzungs_log(&vault).is_empty());
}

#[test]
fn unsichere_voraussetzungen_hides_withheld_exam_lessons() {
    let (_d, vault) = vault();
    let knoten = Id::new();
    let lektion = Id::new();
    let fach = "01M61H2CE45YKR6N0PCTWSMM3C";
    std::fs::write(
        vault.path("knoten").join(format!("{knoten}-k.md")),
        format!("---\nid: {knoten}\ntyp: knoten\nschema: 1\ntitel: Drehimpuls\nart: begriff\nfach: {fach}\n---\n"),
    )
    .unwrap();
    let l_dir = vault.path("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/lektionen");
    std::fs::create_dir_all(&l_dir).unwrap();
    std::fs::write(
        l_dir.join(format!("{lektion}-l.md")),
        format!("---\nid: {lektion}\ntyp: lektion\nschema: 1\ntitel: Geheime Aufgabe\nfach: {fach}\nvoraussetzungen:\n  - {knoten}\n---\n## A {{#s-a}}\nText\n"),
    )
    .unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    assert_eq!(
        unsichere_voraussetzungen(&vault, lektion, jetzt)
            .unwrap()
            .len(),
        1
    );

    let p_dir = vault.path("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&p_dir).unwrap();
    let p = Id::new();
    std::fs::write(
        p_dir.join(format!("{p}-p.md")),
        format!("---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {lektion}\n---\n"),
    )
    .unwrap();
    assert!(unsichere_voraussetzungen(&vault, lektion, jetzt)
        .unwrap()
        .is_empty());
}

#[test]
fn lektionen_respects_learning_state_reset() {
    let (_d, vault) = vault();
    let sitzung_id = Id::new().to_string();
    let t_start = "2026-11-20T10:00:00+01:00";
    let t_ende = "2026-11-20T10:20:00+01:00";
    for ev in [
        serde_json::json!({
            "art": "start",
            "modus": "lern",
            "sitzung": sitzung_id,
            "lektion": LEKTION,
            "t": t_start
        }),
        serde_json::json!({
            "art": "ende",
            "grund": "fertig",
            "sitzung": sitzung_id,
            "lektion": LEKTION,
            "t": t_ende
        }),
    ] {
        let serde_json::Value::Object(map) = ev else {
            unreachable!()
        };
        crate::log::append(&vault.path("sitzungen"), "pc", map).unwrap();
    }

    let vorher = beispiel_lektion(&vault);
    assert!(vorher.begonnen);
    assert!(vorher.abgeschlossen);
    assert!(vorher.zuletzt.is_some());

    let t_reset = chrono::DateTime::parse_from_rfc3339("2026-11-21T12:00:00+01:00").unwrap();
    crate::zuruecksetzen::zuruecksetzen(&vault, &crate::zuruecksetzen::Auswahl::default(), t_reset)
        .unwrap();

    let nachher = beispiel_lektion(&vault);
    assert!(!nachher.begonnen);
    assert!(!nachher.abgeschlossen);
    assert!(nachher.zuletzt.is_none());
}
