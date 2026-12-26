//! KW6: the second call builds the tiles one after another. The fake provider plays the model of
//! the role „bauen“; what is checked is the order, the cut-off, and that a failure frees the line.

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use chrono::{DateTime, FixedOffset};
use lern_core::bretter::{self, bau, protokoll};
use lern_core::skills::{self, FREI};
use lern_core::{ki::Verbrauch, Id, Vault};
use lern_ki_http::{
    arbeite_ab, frei_zug, Anfrage, Antwort, Ausgang, HttpFehler, StopGrund, Transport,
};
use lern_mcp::tutor::TutorKasten;
use serde_json::{json, Value};
use tokio::sync::watch;

/// Answers from a script, notes every request, and counts calls running at the same time.
struct Attrappe {
    antworten: Mutex<Vec<Result<Antwort, HttpFehler>>>,
    anfragen: Mutex<Vec<Anfrage>>,
    hang: bool,
}

impl Attrappe {
    fn neu(mut antworten: Vec<Result<Antwort, HttpFehler>>) -> Self {
        antworten.reverse();
        Attrappe {
            antworten: Mutex::new(antworten),
            anfragen: Mutex::new(Vec::new()),
            hang: false,
        }
    }
}

impl Transport for Attrappe {
    fn modell(&self) -> &str {
        "claude-opus-5-5"
    }
    fn max_tokens(&self) -> u32 {
        100
    }
    async fn sende(
        &self,
        anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Antwort, HttpFehler> {
        self.anfragen.lock().unwrap().push(anfrage.clone());
        if self.hang {
            std::future::pending::<()>().await;
        }
        let a = self
            .antworten
            .lock()
            .unwrap()
            .pop()
            .unwrap_or(Err(HttpFehler::Netz("keine Antwort mehr".into())))?;
        text(&a.text);
        Ok(a)
    }
}

fn verbrauch() -> Verbrauch {
    Verbrauch {
        tokens_ein: 1000,
        tokens_aus: 100,
        ..Verbrauch::default()
    }
}

fn wort(text: &str) -> Result<Antwort, HttpFehler> {
    Ok(Antwort {
        modell: "claude-opus-5-5".into(),
        text: text.into(),
        inhalt: vec![json!({"type": "text", "text": text})],
        werkzeug: None,
        stop: StopGrund::EndTurn,
        verbrauch: verbrauch(),
    })
}

fn ruf(name: &str, eingabe: Value) -> Result<Antwort, HttpFehler> {
    Ok(Antwort {
        modell: "claude-opus-5-5".into(),
        text: String::new(),
        inhalt: vec![json!({"type": "tool_use", "id": "t1", "name": name, "input": eingabe})],
        werkzeug: None,
        stop: StopGrund::ToolUse,
        verbrauch: verbrauch(),
    })
}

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

fn jetzt() -> DateTime<FixedOffset> {
    chrono::Local::now().fixed_offset()
}

/// A lesson at its first dot with a main tile; gives the board and the main tile.
fn lektion() -> (tempfile::TempDir, Vault, bretter::BrettKopf, String) {
    let dir = tempfile::tempdir().unwrap();
    kopiere(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault"),
        dir.path(),
    );
    let v = Vault::open(dir.path()).unwrap();
    v.set_device("test").unwrap();
    let kopf = bretter::whiteboards::anlegen_frei(&v, "Wellen", None, jetzt()).unwrap();
    let plan = Id::new().to_string();
    for e in [
        json!({"art": "wb_plan", "brett": kopf.id, "plan": plan, "ablauf": "lektion",
            "schritte": [{"titel": "Gruppe"}, {"titel": "Phase"}]}),
        json!({"art": "wb_schritt", "brett": kopf.id, "plan": plan, "schritt": 0}),
    ] {
        protokoll::schreibe(&v, e.as_object().unwrap().clone(), jetzt()).unwrap();
    }
    let wahl = skills::waehle(FREI);
    let mut k = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
    let e = lern_core::dialog::Werkzeugkasten::ausfuehren(
        &mut k,
        &lern_core::dialog::WerkzeugAufruf {
            id: "x".into(),
            name: "brett_block".into(),
            eingabe: json!({"brett": kopf.id, "elemente": [{"art": "text", "text": "Gruppe"}],
                "block": {"art": "was_ist_das", "thema": "Gruppe",
                    "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Die Gruppe."}]}}),
        },
    );
    assert!(!e.fehler, "{}", e.text);
    let haupt = serde_json::from_str::<Value>(&e.text).unwrap()["elemente"][0]
        .as_str()
        .unwrap()
        .to_string();
    (dir, v, kopf, haupt)
}

/// The scripted answers of one build: lays one tile beside the main tile, then says it is done.
fn baut(brett: &str, haupt: &str, satz: &str) -> Vec<Result<Antwort, HttpFehler>> {
    vec![
        ruf(
            "brett_block",
            json!({"brett": brett, "elemente": [{"art": "text", "text": satz, "unter": haupt}],
                "block": {"art": "frei", "schritte": [{"kachel": 1, "satz": satz}]}}),
        ),
        wort("Fertig."),
    ]
}

/// The call of the role „bauen“ over a fake provider, as the app makes it over a real one.
async fn rufe(a: &Attrappe, v: &Vault, text: &str) -> Result<(), String> {
    let wahl = skills::waehle(FREI);
    let mut k = TutorKasten::neu(v.clone(), &wahl, jetzt()).map_err(|e| e.to_string())?;
    let mut still = |_: &str| {};
    frei_zug(a, v, &mut k, &wahl, "", &[], text, None, &mut still)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn lege_frage(v: &Vault, kopf: &bretter::BrettKopf, frage: &str, was: &str) -> bau::Bau {
    protokoll::unterbrochen(v, kopf, Some(frage), jetzt()).unwrap();
    bau::auftrag(v, &kopf.id, was, None, jetzt()).unwrap()
}

/// Two questions one after the other: the tiles are built in the order of the questions, never two
/// at once, each carries its own question, and nothing is left open.
#[tokio::test]
async fn two_questions_in_a_row_are_built_one_after_another_in_order() {
    let (_d, v, kopf, haupt) = lektion();
    let a = lege_frage(&v, &kopf, "Warum die Gruppe?", "Skizze der Gruppe");
    let b = lege_frage(&v, &kopf, "Und die Phase?", "Skizze der Phase");
    let mut skript = baut(&kopf.id, &haupt, "Gruppe, gezeichnet");
    skript.extend(baut(&kopf.id, &haupt, "Phase, gezeichnet"));
    let modell = Attrappe::neu(skript);
    let aktiv = AtomicUsize::new(0);
    let hoechstens = AtomicUsize::new(0);
    let (_tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let ergebnis = arbeite_ab(
        &v,
        &kopf.id,
        &mut rx,
        |_bau, text| {
            let (modell, aktiv, hoechstens, v) = (&modell, &aktiv, &hoechstens, &v);
            async move {
                hoechstens.fetch_max(aktiv.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                let r = rufe(modell, v, &text).await;
                aktiv.fetch_sub(1, Ordering::SeqCst);
                r
            }
        },
        &mut |z: &str| zeilen.push(z.to_string()),
        &mut || {},
    )
    .await;
    assert_eq!(hoechstens.load(Ordering::SeqCst), 1, "one build at a time");
    let ids: Vec<&str> = ergebnis.iter().map(|(b, _)| b.id.as_str()).collect();
    assert_eq!(ids, [a.id.as_str(), b.id.as_str()]);
    assert!(ergebnis
        .iter()
        .all(|(_, o)| matches!(o, Ausgang::Fertig(Some(_)))));
    assert!(zeilen.is_empty());
    // The second request of the model came only after the first build was over.
    let anfragen = modell.anfragen.lock().unwrap();
    assert_eq!(anfragen.len(), 4);
    let nutzer = |i: usize| anfragen[i].messages[0]["content"].to_string();
    assert!(nutzer(0).contains("Skizze der Gruppe") && nutzer(2).contains("Skizze der Phase"));
    assert!(nutzer(0).contains("Warum die Gruppe?"));
    let log = protokoll::lesen(&v, Some(&kopf.id)).unwrap();
    let neben: Vec<_> = log
        .iter()
        .filter(|e| e["art"] == "wb_nebenkachel")
        .collect();
    assert_eq!(neben.len(), 2);
    assert_eq!(
        (neben[0]["nummer"].as_str(), neben[0]["text"].as_str()),
        (Some("1a"), Some("Warum die Gruppe?"))
    );
    assert_eq!(
        (neben[1]["nummer"].as_str(), neben[1]["text"].as_str()),
        (Some("1b"), Some("Und die Phase?"))
    );
    assert!(bau::offene(&v, &kopf.id, jetzt()).unwrap().is_empty());
}

/// A cut-off ends the build that runs and the ones that wait: placeholders gone, a line each for
/// the app log, the tutor has his sentence.
#[tokio::test]
async fn a_cut_off_ends_the_running_build_and_the_ones_waiting() {
    let (_d, v, kopf, _haupt) = lektion();
    lege_frage(&v, &kopf, "Warum die Gruppe?", "Skizze der Gruppe");
    lege_frage(&v, &kopf, "Und die Phase?", "Skizze der Phase");
    let mut modell = Attrappe::neu(Vec::new());
    modell.hang = true;
    let (tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let mut hoere = |z: &str| zeilen.push(z.to_string());
    let mut keine = || {};
    let lauf = arbeite_ab(
        &v,
        &kopf.id,
        &mut rx,
        |_b, text| {
            let (modell, v) = (&modell, &v);
            async move { rufe(modell, v, &text).await }
        },
        &mut hoere,
        &mut keine,
    );
    let abbrechen = async {
        // Only when the first one builds, as the learner does it from the placeholder.
        while !bau::offene(&v, &kopf.id, jetzt())
            .unwrap()
            .first()
            .is_some_and(|b| b.laeuft)
        {
            tokio::task::yield_now().await;
        }
        tx.send(()).unwrap();
    };
    let (ergebnis, ()) = tokio::join!(lauf, abbrechen);
    assert_eq!(ergebnis.len(), 2);
    assert!(ergebnis
        .iter()
        .all(|(_, o)| *o == Ausgang::Fehler("abgebrochen".into())));
    assert_eq!(zeilen.len(), 2);
    assert!(zeilen[0].contains("abgebrochen"));
    assert!(bau::offene(&v, &kopf.id, jetzt()).unwrap().is_empty());
    assert_eq!(
        modell.anfragen.lock().unwrap().len(),
        1,
        "the second never started"
    );
    assert!(bau::fehlersatz(&ergebnis[0].0).contains("ließ sich nicht bauen"));
}

/// A call that fails, or ends without laying a tile, is a failure with a line; the order behind it
/// still runs.
#[tokio::test]
async fn a_failed_build_does_not_stop_the_one_behind_it() {
    let (_d, v, kopf, haupt) = lektion();
    lege_frage(&v, &kopf, "Warum die Gruppe?", "Skizze der Gruppe");
    lege_frage(&v, &kopf, "Und die Phase?", "Skizze der Phase");
    lege_frage(&v, &kopf, "Und die Welle?", "Skizze der Welle");
    // First: the model only talks. Second: the connection breaks. Third: it works.
    let mut skript = vec![wort("Ich zeichne gleich.")];
    skript.push(Err(HttpFehler::Netz("kein Netz".into())));
    skript.extend(baut(&kopf.id, &haupt, "Welle, gezeichnet"));
    let modell = Attrappe::neu(skript);
    let (_tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let ergebnis = arbeite_ab(
        &v,
        &kopf.id,
        &mut rx,
        |_b, text| {
            let (modell, v) = (&modell, &v);
            async move { rufe(modell, v, &text).await }
        },
        &mut |z: &str| zeilen.push(z.to_string()),
        &mut || {},
    )
    .await;
    assert_eq!(ergebnis.len(), 3);
    assert!(matches!(&ergebnis[0].1, Ausgang::Fehler(f) if f.contains("keine Kachel")));
    assert!(matches!(&ergebnis[1].1, Ausgang::Fehler(f) if f.contains("kein Netz")));
    assert!(matches!(&ergebnis[2].1, Ausgang::Fertig(Some(_))));
    assert_eq!(zeilen.len(), 2);
    assert!(bau::offene(&v, &kopf.id, jetzt()).unwrap().is_empty());
    // His third question is the label of the tile, not the latest question asked meanwhile.
    let log = protokoll::lesen(&v, Some(&kopf.id)).unwrap();
    let n = log.iter().find(|e| e["art"] == "wb_nebenkachel").unwrap();
    assert_eq!(n["text"], "Und die Welle?");
}

/// The lesson goes on while an order waits: the tile would lie beside the wrong dot, so it is not
/// built, and the learner is told the reason.
#[tokio::test]
async fn an_order_of_an_earlier_dot_is_not_built() {
    let (_d, v, kopf, _haupt) = lektion();
    let a = lege_frage(&v, &kopf, "Warum die Gruppe?", "Skizze der Gruppe");
    bretter::plan::weiter(&v, &kopf.id, jetzt()).unwrap();
    let modell = Attrappe::neu(Vec::new());
    let (_tx, mut rx) = watch::channel(());
    let ergebnis = arbeite_ab(
        &v,
        &kopf.id,
        &mut rx,
        |_b, text| {
            let (modell, v) = (&modell, &v);
            async move { rufe(modell, v, &text).await }
        },
        &mut |_: &str| {},
        &mut || {},
    )
    .await;
    assert_eq!(
        ergebnis,
        [(
            a,
            Ausgang::Fehler("Die Lektion ist schon weitergegangen.".into())
        )]
    );
    assert!(
        modell.anfragen.lock().unwrap().is_empty(),
        "no call was paid"
    );
}

/// If the log cannot be written while cancelling queued orders, `arbeite_ab` stops instead of
/// looping forever on the same order.
#[tokio::test]
async fn a_write_error_during_cut_off_does_not_loop_forever() {
    let (_d, v, kopf, _haupt) = lektion();
    lege_frage(&v, &kopf, "Erste Frage?", "Skizze 1");
    lege_frage(&v, &kopf, "Zweite Frage?", "Skizze 2");
    let mut modell = Attrappe::neu(Vec::new());
    modell.hang = true;
    let (tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let mut hoere = |z: &str| zeilen.push(z.to_string());
    let mut keine = || {};
    let lauf = arbeite_ab(
        &v,
        &kopf.id,
        &mut rx,
        |_b, text| {
            let (modell, v) = (&modell, &v);
            async move { rufe(modell, v, &text).await }
        },
        &mut hoere,
        &mut keine,
    );
    let abbrechen = async {
        while !bau::offene(&v, &kopf.id, jetzt())
            .unwrap()
            .first()
            .is_some_and(|b| b.laeuft)
        {
            tokio::task::yield_now().await;
        }
        // Remove the device name so writing the next `wb_bau_fehler` fails cleanly.
        let _ = std::fs::remove_file(v.root().join(".lern/geraet"));
        tx.send(()).unwrap();
    };
    let (ergebnis, ()) = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        tokio::join!(lauf, abbrechen)
    })
    .await
    .expect("arbeite_ab must not loop forever");
    assert!(!ergebnis.is_empty() && ergebnis.len() <= 2);
}

#[tokio::test]
async fn stalled_build_times_out_retries_once_and_succeeds() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    let (_d, v, kopf, haupt) = lektion();
    lege_frage(&v, &kopf, "Warum die Gruppe?", "Skizze der Gruppe");
    let versuche = Arc::new(AtomicUsize::new(0));
    let modell = Attrappe::neu(baut(&kopf.id, &haupt, "Gruppe, gezeichnet"));
    let (_tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let ergebnis = lern_ki_http::arbeite_ab_mit_frist(
        &v,
        &kopf.id,
        &mut rx,
        Duration::from_millis(60),
        1,
        |_b, text| {
            let (modell, v, versuche) = (&modell, &v, Arc::clone(&versuche));
            async move {
                let n = versuche.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    std::future::pending::<Result<(), String>>().await
                } else {
                    rufe(modell, v, &text).await
                }
            }
        },
        &mut |z: &str| zeilen.push(z.to_string()),
        &mut || {},
    )
    .await;
    assert_eq!(versuche.load(Ordering::SeqCst), 2);
    assert_eq!(ergebnis.len(), 1);
    assert!(matches!(&ergebnis[0].1, Ausgang::Fertig(Some(_))));
    assert!(
        zeilen
            .iter()
            .any(|z| z.contains("Kachel-Bau-Timeout") && z.contains("Retry")),
        "expected diagnostic retry log line, got {zeilen:?}"
    );
    assert!(bau::offene(&v, &kopf.id, jetzt()).unwrap().is_empty());
}

#[tokio::test]
async fn double_stalled_build_fails_cleanly_and_runs_next_order() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    let (_d, v, kopf, haupt) = lektion();
    lege_frage(&v, &kopf, "Hängt?", "Skizze 1");
    lege_frage(&v, &kopf, "Läuft?", "Skizze 2");
    let aufrufe = Arc::new(AtomicUsize::new(0));
    let modell = Attrappe::neu(baut(&kopf.id, &haupt, "Läuft, gezeichnet"));
    let (_tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let ergebnis = lern_ki_http::arbeite_ab_mit_frist(
        &v,
        &kopf.id,
        &mut rx,
        Duration::from_millis(50),
        1,
        |b, text| {
            let (modell, v, aufrufe) = (&modell, &v, Arc::clone(&aufrufe));
            async move {
                aufrufe.fetch_add(1, Ordering::SeqCst);
                if b.was == "Skizze 1" {
                    std::future::pending::<Result<(), String>>().await
                } else {
                    rufe(modell, v, &text).await
                }
            }
        },
        &mut |z: &str| zeilen.push(z.to_string()),
        &mut || {},
    )
    .await;
    assert_eq!(aufrufe.load(Ordering::SeqCst), 3);
    assert_eq!(ergebnis.len(), 2);
    assert!(matches!(
        &ergebnis[0].1,
        Ausgang::Fehler(f) if f.contains("Zeitüberschreitung") && f.contains("timed out")
    ));
    assert!(matches!(&ergebnis[1].1, Ausgang::Fertig(Some(_))));
    assert!(
        zeilen.iter().any(|z| z.contains("endgültig abgebrochen")),
        "expected final timeout diagnostic line, got {zeilen:?}"
    );
    assert!(bau::offene(&v, &kopf.id, jetzt()).unwrap().is_empty());
}

#[tokio::test]
async fn stall_error_from_provider_retries_once_while_other_errors_do_not() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    let (_d, v, kopf, haupt) = lektion();
    lege_frage(&v, &kopf, "Stall?", "Skizze stall");
    lege_frage(&v, &kopf, "Kaputt?", "Skizze kaputt");
    let stall_versuche = Arc::new(AtomicUsize::new(0));
    let andere_versuche = Arc::new(AtomicUsize::new(0));
    let modell = Attrappe::neu(baut(&kopf.id, &haupt, "Nach Retry da"));
    let (_tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let ergebnis = lern_ki_http::arbeite_ab_mit_frist(
        &v,
        &kopf.id,
        &mut rx,
        Duration::from_secs(2),
        1,
        |b, text| {
            let (modell, v) = (&modell, &v);
            let stall_versuche = Arc::clone(&stall_versuche);
            let andere_versuche = Arc::clone(&andere_versuche);
            async move {
                if b.was == "Skizze stall" {
                    if stall_versuche.fetch_add(1, Ordering::SeqCst) == 0 {
                        Err("Zeitüberschreitung: gemini-4-neon antwortet seit 90.0 s nicht (timed out)".into())
                    } else {
                        rufe(modell, v, &text).await
                    }
                } else {
                    andere_versuche.fetch_add(1, Ordering::SeqCst);
                    Err("Ungültige Anfrage".into())
                }
            }
        },
        &mut |z: &str| zeilen.push(z.to_string()),
        &mut || {},
    )
    .await;
    assert_eq!(stall_versuche.load(Ordering::SeqCst), 2);
    assert_eq!(andere_versuche.load(Ordering::SeqCst), 1);
    assert!(matches!(&ergebnis[0].1, Ausgang::Fertig(Some(_))));
    assert!(matches!(&ergebnis[1].1, Ausgang::Fehler(f) if f == "Ungültige Anfrage"));
    assert!(zeilen.iter().any(|z| z.contains("Kachel-Bau-Stall")));
}

#[tokio::test]
async fn abort_token_during_stalled_build_prevents_retry() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    let (_d, v, kopf, _haupt) = lektion();
    lege_frage(&v, &kopf, "Warum?", "Skizze");
    let versuche = Arc::new(AtomicUsize::new(0));
    let (tx, mut rx) = watch::channel(());
    let mut zeilen = Vec::new();
    let mut hoere = |z: &str| zeilen.push(z.to_string());
    let mut keine = || {};
    let lauf = lern_ki_http::arbeite_ab_mit_frist(
        &v,
        &kopf.id,
        &mut rx,
        Duration::from_secs(5),
        1,
        |_b, _text| {
            let versuche = Arc::clone(&versuche);
            async move {
                versuche.fetch_add(1, Ordering::SeqCst);
                std::future::pending::<Result<(), String>>().await
            }
        },
        &mut hoere,
        &mut keine,
    );
    let stopp = async {
        while versuche.load(Ordering::SeqCst) == 0 {
            tokio::task::yield_now().await;
        }
        tx.send(()).unwrap();
    };
    let (ergebnis, ()) = tokio::join!(lauf, stopp);
    assert_eq!(versuche.load(Ordering::SeqCst), 1);
    assert_eq!(ergebnis.len(), 1);
    assert_eq!(ergebnis[0].1, Ausgang::Fehler("abgebrochen".into()));
}
