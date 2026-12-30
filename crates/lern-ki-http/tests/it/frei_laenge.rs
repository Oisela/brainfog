//! An answer cut off at `max_tokens` (test Z1 of 0.7, cause 3): over the API a long block ran into
//! the limit and the chat said only that there was no answer at all.

use std::sync::Mutex;

use lern_core::dialog::{Ergebnis, WerkzeugAufruf, WerkzeugDef, Werkzeugkasten};
use lern_core::ki;
use lern_core::skills::{self, FREI};
use lern_core::Vault;
use lern_ki_http::{
    frei_zug, vorbereiten_zug_mit_optionen, Anfrage, Antwort, FreiOptionen, HttpFehler, Sammler,
    Transport, FREI_BLOCK_ZU_LANG, FREI_MAX_TOKENS, FREI_OHNE_ANTWORT, FREI_ZU_LANG,
    VORBEREITEN_MAX_TOKENS,
};
use serde_json::{json, Value};

/// Streams scripted Anthropic events through the real SSE collector, with the limit the app gives
/// a free question: the collector decides what a cut-off answer looks like, not the test.
struct Attrappe {
    antworten: Mutex<Vec<Vec<Value>>>,
    anfragen: Mutex<Vec<Anfrage>>,
}

impl Attrappe {
    fn neu(antworten: Vec<Vec<Value>>) -> Self {
        Self {
            antworten: Mutex::new(antworten),
            anfragen: Mutex::new(Vec::new()),
        }
    }
}

impl Transport for Attrappe {
    fn modell(&self) -> &str {
        "claude-opus-5-5"
    }

    fn max_tokens(&self) -> u32 {
        FREI_MAX_TOKENS
    }

    async fn sende(
        &self,
        anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Antwort, HttpFehler> {
        self.anfragen.lock().unwrap().push(anfrage.clone());
        let mut s = Sammler::neu("claude-opus-5-5", FREI_MAX_TOKENS);
        for e in self.antworten.lock().unwrap().remove(0) {
            let zeile = format!("event: {}\ndata: {e}\n\n", e["type"].as_str().unwrap());
            s.stueck(zeile.as_bytes(), text)?;
        }
        s.ende()
    }
}

/// Only counts the calls; a half written block must never reach a tool.
#[derive(Default)]
struct Kasten(usize);

impl Werkzeugkasten for Kasten {
    fn werkzeuge(&self) -> Vec<WerkzeugDef> {
        vec![WerkzeugDef {
            name: "brett_block".into(),
            beschreibung: "Ein Block.".into(),
            schema: json!({"type": "object"}),
        }]
    }

    fn ausfuehren(&mut self, _: &WerkzeugAufruf) -> Ergebnis {
        self.0 += 1;
        Ergebnis::gut("ok")
    }
}

/// One answer as the API streams it: an optional text, an optional tool call whose input arrives
/// as `json` (cut off mid-way when the limit hit), and the stop reason.
fn antwort(text: &str, werkzeug: Option<&str>, stop: &str) -> Vec<Value> {
    let mut e = vec![
        json!({"type": "message_start", "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 1000}}}),
    ];
    if !text.is_empty() {
        e.push(json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}));
        e.push(json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}));
    }
    if let Some(json) = werkzeug {
        e.push(json!({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "t1", "name": "brett_block", "input": {}}}));
        e.push(json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": json}}));
    }
    e.push(json!({"type": "message_delta", "delta": {"stop_reason": stop}, "usage": {"output_tokens": FREI_MAX_TOKENS}}));
    e.push(json!({"type": "message_stop"}));
    e
}

/// What Anthropic sends when the limit hits inside a block: the input JSON just stops.
const HALB: &str = r#"{"titel": "Kräfte", "schritte": [{"text": "Zuerst"#;

async fn frage_mit_anfragen(antworten: Vec<Vec<Value>>) -> (String, String, usize, Vec<Anfrage>) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test").unwrap();
    let a = Attrappe::neu(antworten);
    let mut k = Kasten::default();
    let mut live = String::new();
    let r = frei_zug(
        &a,
        &v,
        &mut k,
        &skills::waehle(FREI),
        "",
        &[],
        "Weiter",
        None,
        &mut |t| live.push_str(t),
    )
    .await
    .unwrap();
    let anfragen = a.anfragen.into_inner().unwrap();
    (r.text, live, k.0, anfragen)
}

async fn frage(antworten: Vec<Vec<Value>>) -> (String, String, usize) {
    let (t, l, g, _) = frage_mit_anfragen(antworten).await;
    (t, l, g)
}

#[tokio::test]
async fn a_cut_off_answer_keeps_its_words_and_says_it_broke_off() {
    let (text, live, _) = frage(vec![antwort("Die Kraft ist", None, "max_tokens")]).await;
    assert_eq!(text, format!("Die Kraft ist\n\n{FREI_ZU_LANG}"));
    assert_eq!(live, text);
}

#[tokio::test]
async fn a_cut_off_answer_without_words_is_no_missing_answer() {
    let (text, _, _) = frage(vec![antwort("", None, "max_tokens")]).await;
    assert_eq!(text, FREI_ZU_LANG);
    assert_ne!(text, FREI_OHNE_ANTWORT);
}

#[tokio::test]
async fn a_half_written_block_reaches_no_tool_and_the_chat_says_so() {
    // First cut-off retries once; a second cut-off ends the turn with `FREI_BLOCK_ZU_LANG`.
    let (text, live, gerufen) = frage(vec![
        antwort("Ich zeichne.", Some(HALB), "max_tokens"),
        antwort("", Some(HALB), "max_tokens"),
    ])
    .await;
    assert_eq!(gerufen, 0);
    assert_eq!(text, format!("Ich zeichne.\n\n{FREI_BLOCK_ZU_LANG}"));
    assert_eq!(live, text);
}

/// The Z1 path: "Weiter", the model first reads, then a long block breaks off in the next round.
#[tokio::test]
async fn a_block_cut_off_after_a_first_round_is_no_missing_answer() {
    let (text, live, gerufen) = frage(vec![
        antwort("", Some("{}"), "tool_use"),
        antwort("", Some(HALB), "max_tokens"),
        antwort("", Some(HALB), "max_tokens"),
    ])
    .await;
    assert_eq!(gerufen, 1, "only the complete call of the first round runs");
    assert_eq!(text, FREI_BLOCK_ZU_LANG);
    assert_ne!(text, FREI_OHNE_ANTWORT);
    assert_eq!(live, text);
}

/// LZ1: a tool call cut off at `Stop::Laenge` automatically retries once with a hint to keep the
/// tile shorter and send one per call, so the preparation plan still arrives.
#[tokio::test]
async fn a_cut_off_tool_call_retries_once_and_delivers_the_plan() {
    let (text, _, gerufen, anfragen) = frage_mit_anfragen(vec![
        antwort("", Some(HALB), "max_tokens"),
        antwort(
            "Titel: Quantenmechanik\n1. Wellenfunktion\n   - Definition",
            Some("{}"),
            "tool_use",
        ),
        antwort("", None, "end_turn"),
    ])
    .await;
    assert_eq!(anfragen.len(), 3, "cut-off + retry + final round");
    assert_eq!(
        gerufen, 1,
        "only the complete tool call from the retry runs"
    );
    assert!(text.contains("1. Wellenfunktion"), "{text}");
    assert!(!text.contains(FREI_BLOCK_ZU_LANG), "{text}");
    let zweite = serde_json::to_string(&anfragen[1].messages).unwrap();
    assert!(zweite.contains("Kachel kürzer"), "{zweite}");
    assert!(zweite.contains("eine pro Aufruf"), "{zweite}");
    assert!(
        !zweite.contains("tool_use"),
        "half-written tool call must not be sent back: {zweite}"
    );
}

/// A long block with eight steps, tiles and the reasoning of the model did not fit into 4096. The
/// higher limit must not lock the budget: the worst case of one Opus call stays a small share of the
/// default budget.
#[test]
fn the_limit_fits_a_long_block_and_leaves_the_budget_usable() {
    const { assert!(FREI_MAX_TOKENS >= 16_000) };
    let schlimmstenfalls =
        ki::hoechstkosten_usd("claude-opus-5-5", 20_000, u64::from(FREI_MAX_TOKENS));
    assert!(
        schlimmstenfalls < ki::STANDARD_BUDGET_USD / 20.0,
        "{schlimmstenfalls}"
    );
}

/// LZ1: preparing gets its own higher `max_tokens` without changing conversation calls.
#[test]
fn vorbereiten_max_tokens_exceeds_frei_and_fits_budget() {
    const { assert!(VORBEREITEN_MAX_TOKENS >= 32_000) };
    const { assert!(VORBEREITEN_MAX_TOKENS > FREI_MAX_TOKENS) };
    let schlimmstenfalls =
        ki::hoechstkosten_usd("claude-opus-5-5", 20_000, u64::from(VORBEREITEN_MAX_TOKENS));
    assert!(
        schlimmstenfalls < ki::STANDARD_BUDGET_USD / 5.0,
        "{schlimmstenfalls}"
    );
}

async fn frage_von(frage: &str, antworten: Vec<Vec<Value>>) -> (String, String, Vec<Anfrage>) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test").unwrap();
    let a = Attrappe::neu(antworten);
    let mut live = String::new();
    let r = frei_zug(
        &a,
        &v,
        &mut Kasten::default(),
        &skills::waehle(FREI),
        "",
        &[],
        frage,
        None,
        &mut |t| live.push_str(t),
    )
    .await
    .unwrap();
    (r.text, live, a.anfragen.into_inner().unwrap())
}

/// RM1: an action asked for gets one sentence, whatever the model says; the
/// prompt of every turn names the setting.
#[tokio::test]
async fn an_action_asked_for_is_cut_after_one_sentence_over_all_rounds() {
    let runden = || {
        vec![
            antwort("Ich schau kurz nach.", Some("{}"), "tool_use"),
            antwort(
                "Hier ist es. Es hat zwölf Kapitel. Willst du anfangen?",
                None,
                "end_turn",
            ),
        ]
    };
    let (text, live, anfragen) = frage_von("Öffne das Skriptum", runden()).await;
    assert_eq!(text, "Ich schau kurz nach.");
    assert_eq!(live.trim_end(), text);
    assert!(anfragen[0].system.contains("# Redemenge"));
    let (text, _, _) = frage_von("Erklär mir das Skriptum", runden()).await;
    assert!(text.ends_with("Willst du anfangen?"), "{text}");
}

/// Tool box with a writing preparation tool (`erklaer_bauen`, `Klasse != Lesen`).
#[derive(Default)]
struct ErklaerKasten(usize);

impl Werkzeugkasten for ErklaerKasten {
    fn werkzeuge(&self) -> Vec<WerkzeugDef> {
        vec![WerkzeugDef {
            name: "erklaer_bauen".into(),
            beschreibung: "Baut eine Erklärkachel.".into(),
            schema: json!({"type": "object"}),
        }]
    }

    fn ausfuehren(&mut self, _: &WerkzeugAufruf) -> Ergebnis {
        self.0 += 1;
        Ergebnis::gut("tafel T1 bereit")
    }
}

fn antwort_mit_werkzeug(text: &str, werkzeug: Option<(&str, &str)>, stop: &str) -> Vec<Value> {
    let mut e = vec![
        json!({"type": "message_start", "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 1000}}}),
    ];
    if !text.is_empty() {
        e.push(json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}));
        e.push(json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}));
    }
    if let Some((name, json_str)) = werkzeug {
        e.push(json!({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "t1", "name": name, "input": {}}}));
        e.push(json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": json_str}}));
    }
    e.push(json!({"type": "message_delta", "delta": {"stop_reason": stop}, "usage": {"output_tokens": 400}}));
    e.push(json!({"type": "message_stop"}));
    e
}

/// VR1821: when a preparation turn finishes tool calls (e.g. `erklaer_bauen` for „Erst Theorie“)
/// and ends with empty text (`end_turn` / thinking-only), `vorbereiten_zug` pushes a final
/// no-tools text round (`tool_choice: none`) so the numbered plan arrives instead of an empty answer.
#[tokio::test]
async fn vorbereiten_zug_forces_final_text_round_after_empty_tool_turn() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test").unwrap();
    let a = Attrappe::neu(vec![
        antwort_mit_werkzeug("", Some(("erklaer_bauen", "{}")), "tool_use"),
        antwort_mit_werkzeug("", None, "end_turn"),
        antwort_mit_werkzeug(
            "Titel: Blatt 5\n1. Aufgabe 1: Gaußsches Gesetz\n   - a) Feld berechnen",
            None,
            "end_turn",
        ),
    ]);
    let mut k = ErklaerKasten::default();
    let mut live = String::new();
    let r = vorbereiten_zug_mit_optionen(
        &a,
        &v,
        &mut k,
        &skills::waehle(FREI),
        "",
        &[],
        "Bereite eine Übung vor.",
        &[],
        FreiOptionen::default(),
        &mut |t| live.push_str(t),
    )
    .await
    .unwrap();
    let anfragen = a.anfragen.into_inner().unwrap();
    assert_eq!(k.0, 1);
    assert_eq!(
        anfragen.len(),
        3,
        "tool call + empty end_turn + forced plan round"
    );
    assert_eq!(anfragen[2].tool_choice, Some(json!({"type": "none"})));
    let letzte = serde_json::to_string(&anfragen[2].messages).unwrap();
    assert!(letzte.contains("nummerierten Plan"), "{letzte}");
    assert!(
        r.text.contains("1. Aufgabe 1: Gaußsches Gesetz"),
        "{}",
        r.text
    );
    assert_eq!(r.stop_grund, None);
    assert_eq!(live, r.text);
}

/// VR1821: a `max_tokens` hit without text recovers via the final no-tools round without appending
/// `FREI_ZU_LANG`, and if the final round still produces no text, `stop_grund` + applog carry the
/// concrete `stop_reason` instead of a blind empty-answer error.
#[tokio::test]
async fn vorbereiten_zug_recovers_from_max_tokens_and_logs_remaining_stop_reason() {
    // Recovery after max_tokens with empty text.
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test").unwrap();
    let a = Attrappe::neu(vec![
        antwort_mit_werkzeug("", None, "max_tokens"),
        antwort_mit_werkzeug("Titel: Blatt 5\n1. Aufgabe 1: Energie", None, "end_turn"),
    ]);
    let mut k = ErklaerKasten::default();
    let r = vorbereiten_zug_mit_optionen(
        &a,
        &v,
        &mut k,
        &skills::waehle(FREI),
        "",
        &[],
        "Bereite eine Übung vor.",
        &[],
        FreiOptionen::default(),
        &mut |_| {},
    )
    .await
    .unwrap();
    assert_eq!(r.text, "Titel: Blatt 5\n1. Aufgabe 1: Energie");
    assert!(!r.text.contains(FREI_ZU_LANG), "{}", r.text);
    assert_eq!(r.stop_grund, None);

    // Genuine remaining failure: final text-only round also ends empty at max_tokens.
    let dir2 = tempfile::tempdir().unwrap();
    let v2 = Vault::init(dir2.path()).unwrap();
    v2.set_device("test").unwrap();
    let a2 = Attrappe::neu(vec![
        antwort_mit_werkzeug("", Some(("erklaer_bauen", "{}")), "tool_use"),
        antwort_mit_werkzeug("", None, "end_turn"),
        antwort_mit_werkzeug("", None, "max_tokens"),
    ]);
    let mut k2 = ErklaerKasten::default();
    let r2 = vorbereiten_zug_mit_optionen(
        &a2,
        &v2,
        &mut k2,
        &skills::waehle(FREI),
        "",
        &[],
        "Bereite eine Übung vor.",
        &[],
        FreiOptionen::default(),
        &mut |_| {},
    )
    .await
    .unwrap();
    assert!(r2.text.trim().is_empty(), "{}", r2.text);
    let grund = r2.stop_grund.as_deref().expect("concrete stop reason");
    assert!(grund.contains("max_tokens"), "{grund}");
    let log = lern_core::applog::letzte(&v2, 10).join("\n");
    assert!(log.contains("max_tokens"), "{log}");
}

/// #2013: image sources passed to `vorbereiten_zug` arrive as real Vision image blocks in the request.
#[tokio::test]
async fn vorbereiten_zug_attaches_vision_images() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test").unwrap();
    let a = Attrappe::neu(vec![antwort_mit_werkzeug(
        "Titel: Optik\n1. [einstieg] Linse",
        None,
        "end_turn",
    )]);
    let mut k = ErklaerKasten::default();
    let bilder = vec![lern_core::korrektur::Foto {
        medientyp: "image/png".into(),
        daten: "iVBORw0KGgo=".into(),
    }];
    let r = vorbereiten_zug_mit_optionen(
        &a,
        &v,
        &mut k,
        &skills::waehle(FREI),
        "",
        &[],
        "Bereite eine Lektion vor.",
        &bilder,
        FreiOptionen::default(),
        &mut |_| {},
    )
    .await
    .unwrap();
    assert!(r.text.contains("Titel: Optik"));
    let anfragen = a.anfragen.into_inner().unwrap();
    let msg = serde_json::to_string(&anfragen[0].messages).unwrap();
    assert!(msg.contains("\"type\":\"image\""), "{msg}");
    assert!(msg.contains("image/png"), "{msg}");
    assert!(msg.contains("iVBORw0KGgo="), "{msg}");
}
