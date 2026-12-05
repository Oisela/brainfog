//! The AI calls of the writing coach against a scripted model (0.8.30, K4): no network, no key.
//! Checked: the call goes out with its own purpose and tool, the checked answer comes back, the
//! cost lands in `ausgaben/`, and an answer that does not fit is paid and says so.

use std::future::Future;
use std::sync::Mutex;

use lern_core::ki::Verbrauch;
use lern_core::schreiben::aufrufe::{
    PunkteVorschlag, SatzPruefung, Ueberdenken, Woerter, WERKZEUG_PUNKTE, WERKZEUG_SATZ,
    WERKZEUG_UEBERDENKEN, WERKZEUG_WOERTER,
};
use lern_core::schreiben::AuftragInhalt;
use lern_core::Vault;
use lern_ki_http::{
    schreiben_punkte, schreiben_satz, schreiben_ueberdenken, schreiben_woerter, Anfrage, Antwort,
    HttpFehler, StopGrund, Transport, Werkzeugaufruf, SCHREIBEN_UEBERDENKEN_MAX_TOKENS,
};
use serde_json::{json, Value};

const MODELL: &str = "claude-sonnet-5";

struct Fake {
    antwort: Mutex<Option<Result<Antwort, HttpFehler>>>,
    anfragen: Mutex<Vec<Anfrage>>,
}

impl Transport for Fake {
    fn modell(&self) -> &str {
        MODELL
    }

    fn max_tokens(&self) -> u32 {
        SCHREIBEN_UEBERDENKEN_MAX_TOKENS
    }

    fn sende(
        &self,
        anfrage: &Anfrage,
        _text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        self.anfragen.lock().unwrap().push(anfrage.clone());
        let a = self.antwort.lock().unwrap().take().expect("one call only");
        async move { a }
    }
}

fn fake(name: &str, eingabe: Option<Value>) -> Fake {
    Fake {
        antwort: Mutex::new(Some(Ok(Antwort {
            modell: MODELL.into(),
            text: String::new(),
            inhalt: vec![],
            werkzeug: eingabe.map(|eingabe| Werkzeugaufruf {
                id: "toolu_1".into(),
                name: name.into(),
                eingabe,
            }),
            stop: StopGrund::ToolUse,
            verbrauch: Verbrauch {
                tokens_ein: 1_000,
                tokens_aus: 500,
                ..Verbrauch::default()
            },
        }))),
        anfragen: Mutex::new(Vec::new()),
    }
}

fn vault() -> (tempfile::TempDir, Vault) {
    let d = tempfile::tempdir().unwrap();
    let v = Vault::init(d.path()).unwrap();
    v.set_device("pc").unwrap();
    (d, v)
}

/// All lines of `ausgaben/` as text, to see the purposes that were paid.
fn ausgaben(v: &Vault) -> String {
    let mut s = String::new();
    for e in std::fs::read_dir(v.path("ausgaben")).unwrap() {
        s.push_str(&std::fs::read_to_string(e.unwrap().path()).unwrap());
    }
    s
}

#[tokio::test]
async fn words_sentence_text_and_points_each_pay_under_their_own_purpose() {
    let (_d, v) = vault();

    let w = Woerter::neu(&v, &["Stopuhr".into(), "Schrödingergleichung".into()]).unwrap();
    let f = fake(
        WERKZEUG_WOERTER,
        Some(json!({"woerter": [
            {"wort": "Stopuhr", "richtig": "Stoppuhr"},
            {"wort": "Schrödingergleichung", "richtig": "Schrödingergleichung"},
        ]})),
    );
    let r = schreiben_woerter(&f, &v, &w).await.unwrap();
    assert_eq!(r.ergebnis["Stopuhr"], "Stoppuhr");
    assert!(r.kosten_usd > 0.0);
    let a = f.anfragen.lock().unwrap()[0].clone();
    assert!(a.system.contains("- Stopuhr") && a.tools.unwrap()[0]["name"] == WERKZEUG_WOERTER);
    assert_eq!(a.tool_choice.unwrap()["type"], "auto");

    let s = SatzPruefung::neu(&v, "Ich glaube das ist gut.", "").unwrap();
    let f = fake(
        WERKZEUG_SATZ,
        Some(
            json!({"befunde": [{"stelle": "glaube das", "art": "komma", "frage": "Fehlt etwas?", "richtig": "glaube, das"}]}),
        ),
    );
    let r = schreiben_satz(&f, &v, &s).await.unwrap();
    assert_eq!((r.ergebnis[0].at, r.ergebnis[0].len), (4, 10));

    let text = "Erstens gilt das Gesetz. Zweitens gilt die Regel. Drittens folgt das Ergebnis aus dem Gesetz.";
    let auftrag = AuftragInhalt {
        punkte: vec!["Quellen nennen".into()],
        ..AuftragInhalt::default()
    };
    let u = Ueberdenken::neu(&v, text, Some(&auftrag)).unwrap();
    let f = fake(
        WERKZEUG_UEBERDENKEN,
        Some(json!({"anmerkungen": [], "verschiebungen": [],
            "punkte": [{"punkt": "Quellen nennen", "stand": "offen", "frage": "Welche Quelle?"}]})),
    );
    let r = schreiben_ueberdenken(&f, &v, &u).await.unwrap();
    assert_eq!(r.ergebnis.punkte.len(), 1);

    let p = PunkteVorschlag::neu(&v, "Schreibe über das Fadenpendel.").unwrap();
    let f = fake(
        WERKZEUG_PUNKTE,
        Some(json!({"punkte": ["Messunsicherheit nennen"]})),
    );
    let r = schreiben_punkte(&f, &v, &p).await.unwrap();
    assert_eq!(r.ergebnis, ["Messunsicherheit nennen"]);

    let log = ausgaben(&v);
    for zweck in [
        "schreiben_woerter",
        "schreiben_satz",
        "schreiben_ueberdenken",
        "schreiben_punkte",
    ] {
        assert!(
            log.contains(&format!("\"zweck\":\"{zweck}\"")),
            "{zweck}: {log}"
        );
    }
}

#[tokio::test]
async fn an_answer_that_does_not_fit_is_paid_and_says_so() {
    let (_d, v) = vault();
    let w = Woerter::neu(&v, &["Stopuhr".into()]).unwrap();
    // No tool call at all.
    let e = schreiben_woerter(&fake(WERKZEUG_WOERTER, None), &v, &w)
        .await
        .unwrap_err()
        .to_string();
    assert!(e.contains("nichts abgegeben") && e.contains('$'), "{e}");
    // A word nobody asked for: nothing usable.
    let f = fake(
        WERKZEUG_WOERTER,
        Some(json!({"woerter": [{"wort": "anderes", "richtig": "x"}]})),
    );
    let e = schreiben_woerter(&f, &v, &w).await.unwrap_err().to_string();
    assert!(e.contains("kein Wort") && e.contains('$'), "{e}");
    // The wrong tool counts as no answer.
    let f = fake(WERKZEUG_SATZ, Some(json!({"befunde": []})));
    assert!(schreiben_woerter(&f, &v, &w).await.is_err());
}
