//! Who answers. The tutor only knows [`Anbieter`] and the types of `lern_core::dialog`; what a
//! provider's wire format looks like stands behind this trait. The Messages API is the first
//! provider: [`anfrage_aus`] and [`zug_aus`] are all of it that the tool layer ever touches.
//!
//! Another provider is one more `impl Anbieter` with its own URL and format, and a key in the
//! keychain. Budget and cost stay in [`bezahlt`] for all of them.

use std::future::Future;

use lern_core::dialog::{
    Bitte, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugAufruf, WerkzeugDef, Zug,
};
use lern_core::ki::{self, Aufruf, OhneLektion, TutorKern, Verbrauch};
use lern_core::{Id, Vault};
use serde_json::{json, Value};

use crate::{
    abrechnen, schaetze_anfrage, Anfrage, Antwort, HttpFehler, StopGrund, Transport, TutorFehler,
};

/// One provider of tool calls.
pub trait Anbieter {
    fn modell_name(&self) -> &str;
    fn antwort_grenze(&self) -> u32;
    /// Input tokens of a request, for the worst case in front of every call.
    fn schaetze_bitte(&self, bitte: &Bitte) -> u64;
    /// `id` of the connection, as [`Transport::verbindung`].
    fn verbindung(&self) -> Option<&str> {
        None
    }
    /// Whether a call costs money. One that does not (a subscription) skips budget and `ausgaben/`.
    fn kostet(&self) -> bool {
        true
    }
    /// Whether `sende_bitte` invokes `text` incrementally as deltas arrive.
    fn streamt_text(&self) -> bool {
        true
    }
    /// Text deltas go to `text` as they arrive.
    fn sende_bitte(
        &self,
        bitte: &Bitte,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send;
    /// Like [`sende_bitte`], with an optional per-request effort override (`low`, `medium`, `high`).
    fn sende_bitte_mit_aufwand(
        &self,
        bitte: &Bitte,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
        let _ = aufwand;
        self.sende_bitte(bitte, text)
    }
}

fn inhalt(n: &Nachricht) -> Vec<Value> {
    n.teile
        .iter()
        .map(|t| match t {
            Teil::Text(t) => json!({"type": "text", "text": t}),
            Teil::Bild { medientyp, daten } => json!({
                "type": "image",
                "source": {"type": "base64", "media_type": medientyp, "data": daten},
            }),
            Teil::Aufruf(a) => {
                json!({"type": "tool_use", "id": a.id, "name": a.name, "input": a.eingabe})
            }
            Teil::Ergebnis { id, text, fehler } => json!({
                "type": "tool_result", "tool_use_id": id, "content": text, "is_error": fehler,
            }),
        })
        .collect()
}

fn ist_anthropic_roh(roh: &Value) -> bool {
    roh.as_array().is_some_and(|bloecke| {
        !bloecke.is_empty()
            && bloecke.iter().all(|b| {
                matches!(
                    b.get("type").and_then(Value::as_str),
                    Some("text" | "thinking" | "redacted_thinking" | "tool_use")
                )
            })
    })
}

/// A request for the Messages API. `auto` and `none` are the only choices there are: `claude-opus-5-5`
/// and `claude-sonnet-5-5` refuse a forced tool with a 400.
pub fn anfrage_aus(b: &Bitte) -> Anfrage {
    let messages = b
        .nachrichten
        .iter()
        .map(|n| match (&n.rolle, &n.roh) {
            (Rolle::Modell, Some(roh)) if ist_anthropic_roh(roh) => {
                json!({"role": "assistant", "content": roh})
            }
            (Rolle::Modell, _) => json!({"role": "assistant", "content": inhalt(n)}),
            (Rolle::Nutzer, _) => json!({"role": "user", "content": inhalt(n)}),
        })
        .collect();
    let mit = !b.werkzeuge.is_empty();
    let tools: Vec<Value> = b
        .werkzeuge
        .iter()
        .map(|w| json!({"name": w.name, "description": w.beschreibung, "input_schema": w.schema}))
        .collect();
    let wahl = match b.wahl {
        Wahl::Auto => json!({"type": "auto", "disable_parallel_tool_use": true}),
        Wahl::Parallel => json!({"type": "auto"}),
        Wahl::Keine => json!({"type": "none"}),
    };
    Anfrage {
        system: b.system.clone(),
        messages,
        tools: mit.then_some(Value::Array(tools)),
        tool_choice: mit.then_some(wahl),
    }
}

fn stop_aus(s: &StopGrund) -> Stop {
    match s {
        StopGrund::EndTurn | StopGrund::StopSequence | StopGrund::PauseTurn => Stop::Ende,
        StopGrund::MaxTokens => Stop::Laenge,
        StopGrund::ToolUse => Stop::Werkzeug,
        StopGrund::Refusal => Stop::Ablehnung,
        StopGrund::Andere(a) => Stop::Anders(a.clone()),
    }
}

/// Converts Messages-API-shaped tool definitions (`[{name, description, input_schema}]`) into
/// provider-agnostic [`WerkzeugDef`] entries for [`Bitte`].
pub(crate) fn werkzeuge_aus(v: Option<Value>) -> Vec<WerkzeugDef> {
    v.and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|w| {
            Some(WerkzeugDef {
                name: w["name"].as_str()?.to_string(),
                beschreibung: w["description"].as_str().unwrap_or_default().to_string(),
                schema: w["input_schema"].clone(),
            })
        })
        .collect()
}

/// Every `tool_use` of the answer, in order; the raw blocks go back unchanged with the next call.
pub fn zug_aus(a: Antwort) -> Zug {
    let mut aufrufe: Vec<WerkzeugAufruf> = a
        .inhalt
        .iter()
        .filter(|b| b["type"] == "tool_use")
        .map(|b| WerkzeugAufruf {
            id: b["id"].as_str().unwrap_or_default().to_string(),
            name: b["name"].as_str().unwrap_or_default().to_string(),
            eingabe: b["input"].clone(),
        })
        .collect();
    if aufrufe.is_empty() {
        if let Some(w) = a.werkzeug {
            aufrufe.push(WerkzeugAufruf {
                id: w.id,
                name: w.name,
                eingabe: w.eingabe,
            });
        }
    }
    Zug {
        modell: a.modell,
        text: a.text,
        aufrufe,
        stop: stop_aus(&a.stop),
        verbrauch: a.verbrauch,
        roh: Some(Value::Array(a.inhalt)),
    }
}

impl<T: Transport + Sync> Anbieter for T {
    fn modell_name(&self) -> &str {
        self.modell()
    }

    fn antwort_grenze(&self) -> u32 {
        self.max_tokens()
    }

    fn schaetze_bitte(&self, bitte: &Bitte) -> u64 {
        schaetze_anfrage(&anfrage_aus(bitte))
    }

    fn verbindung(&self) -> Option<&str> {
        Transport::verbindung(self)
    }

    fn kostet(&self) -> bool {
        Transport::kostet(self)
    }

    fn streamt_text(&self) -> bool {
        Transport::streamt_text(self)
    }

    fn sende_bitte(
        &self,
        bitte: &Bitte,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
        let anfrage = anfrage_aus(bitte);
        async move { self.sende(&anfrage, text).await.map(zug_aus) }
    }

    fn sende_bitte_mit_aufwand(
        &self,
        bitte: &Bitte,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
        let anfrage = anfrage_aus(bitte);
        async move {
            self.sende_mit_aufwand(&anfrage, aufwand, text)
                .await
                .map(zug_aus)
        }
    }
}

/// A paid call whose future is dropped before its end (a question in between, "Abbrechen"): closes
/// its reservation with what streamed so far instead of leaving the worst case open (audit 0.6, 4).
// shortcut: reasoning and tool input stream without text and count as nothing here; read the
// provider's bill if the budget must be exact.
pub(crate) struct Offen<'a> {
    pub(crate) vault: &'a Vault,
    /// Taken once the call ended; then [`abrechnen`] closes it.
    pub(crate) reserviert: Option<Id>,
    /// Input as estimated for the reservation.
    pub(crate) aufruf: Aufruf,
    /// Bytes of text streamed so far, about four to a token.
    pub(crate) gestreamt: u64,
}

impl Drop for Offen<'_> {
    fn drop(&mut self) {
        if let Some(id) = self.reserviert {
            self.aufruf.verbrauch.tokens_aus = self.gestreamt.div_ceil(4);
            // Nobody waits for this call any more; a failing log leaves the worst case open.
            let _ = ki::schreibe_ausgabe(self.vault, id, &self.aufruf);
        }
    }
}

/// Splits an aborted call's estimated input tokens into a proven warm cached prefix
/// (`tokens_cache_lesen`) and uncached tail (`tokens_ein`). Without a proven warm prefix
/// (`warmer_praefix == 0`), books the full conservative uncached estimate (#2028).
fn abbruch_verbrauch(geschaetzt: u64, warmer_praefix: u64) -> Verbrauch {
    let gecacht = warmer_praefix.min(geschaetzt);
    Verbrauch {
        tokens_ein: geschaetzt.saturating_sub(gecacht),
        tokens_cache_lesen: (gecacht > 0).then_some(gecacht),
        ..Verbrauch::default()
    }
}

/// One paid call: the same reservation before and the same logs after it as every other call.
/// `sitzung` goes into `ausgaben/`, so the cost shows up per session.
#[allow(clippy::too_many_arguments)]
pub async fn bezahlt<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    zweck: &str,
    version: u32,
    sitzung: Option<Id>,
    bitte: &Bitte,
    text: &mut (dyn FnMut(&str) + Send),
    warnungen: &mut Vec<String>,
) -> Result<(Zug, f64), TutorFehler> {
    bezahlt_mit_praefix(
        anbieter, vault, zweck, version, sitzung, bitte, 0, text, warnungen,
    )
    .await
}

/// Like [`bezahlt`], with an optional per-request reasoning effort (`low`, `medium`, `high`).
#[allow(clippy::too_many_arguments)]
pub async fn bezahlt_mit_aufwand<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    zweck: &str,
    version: u32,
    sitzung: Option<Id>,
    bitte: &Bitte,
    aufwand: Option<&str>,
    text: &mut (dyn FnMut(&str) + Send),
    warnungen: &mut Vec<String>,
) -> Result<(Zug, f64), TutorFehler> {
    bezahlt_mit_kern(
        anbieter,
        vault,
        &mut OhneLektion::default(),
        zweck,
        version,
        sitzung,
        bitte,
        0,
        aufwand,
        text,
        warnungen,
    )
    .await
}

/// Like [`bezahlt`], with `warmer_praefix` tokens proven cached by an earlier round of the same
/// turn so an aborted follow-up round does not book a full uncached phantom charge (#2028).
#[allow(clippy::too_many_arguments)]
pub(crate) async fn bezahlt_mit_praefix<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    zweck: &str,
    version: u32,
    sitzung: Option<Id>,
    bitte: &Bitte,
    warmer_praefix: u64,
    text: &mut (dyn FnMut(&str) + Send),
    warnungen: &mut Vec<String>,
) -> Result<(Zug, f64), TutorFehler> {
    bezahlt_mit_kern(
        anbieter,
        vault,
        &mut OhneLektion::default(),
        zweck,
        version,
        sitzung,
        bitte,
        warmer_praefix,
        None,
        text,
        warnungen,
    )
    .await
}

/// Like [`bezahlt_mit_praefix`], also logging the call into `kern` (e.g. a guided session log).
#[allow(clippy::too_many_arguments)]
pub(crate) async fn bezahlt_mit_kern<A: Anbieter, K: TutorKern>(
    anbieter: &A,
    vault: &Vault,
    kern: &mut K,
    zweck: &str,
    version: u32,
    sitzung: Option<Id>,
    bitte: &Bitte,
    warmer_praefix: u64,
    aufwand: Option<&str>,
    text: &mut (dyn FnMut(&str) + Send),
    warnungen: &mut Vec<String>,
) -> Result<(Zug, f64), TutorFehler> {
    if !anbieter.kostet() {
        return Ok((
            Box::pin(anbieter.sende_bitte_mit_aufwand(bitte, aufwand, text)).await?,
            0.0,
        ));
    }
    let modell = anbieter.modell_name().to_string();
    let geschaetzt = anbieter.schaetze_bitte(bitte);
    let reserviert = ki::reserviere(
        vault,
        zweck,
        &modell,
        version,
        geschaetzt,
        u64::from(anbieter.antwort_grenze()),
        sitzung,
        anbieter.verbindung(),
    )?;
    let aufruf = |modell: String, verbrauch| Aufruf {
        zweck: zweck.into(),
        modell,
        prompt_version: version,
        verbrauch,
        sitzung,
        verbindung: anbieter.verbindung().map(str::to_string),
    };
    let mut offen = Offen {
        vault,
        reserviert: Some(reserviert),
        aufruf: aufruf(
            modell.clone(),
            abbruch_verbrauch(geschaetzt, warmer_praefix),
        ),
        gestreamt: 0,
    };
    let mut zaehlen = |t: &str| {
        offen.gestreamt += t.len() as u64;
        text(t);
    };
    let ergebnis = Box::pin(anbieter.sende_bitte_mit_aufwand(bitte, aufwand, &mut zaehlen)).await;
    offen.reserviert = None;
    // A provider that names no model is priced as the one asked for.
    let gemeldet = ergebnis.as_ref().map(|z| {
        let m = if z.modell.is_empty() {
            &modell
        } else {
            &z.modell
        };
        (m.clone(), z.verbrauch)
    });
    let kosten = abrechnen(
        vault, kern, &modell, reserviert, gemeldet, &aufruf, warnungen,
    );
    Ok((ergebnis?, kosten))
}

#[cfg(test)]
mod tests {
    use lern_core::dialog::WerkzeugDef;

    use super::*;

    fn bitte(wahl: Wahl) -> Bitte {
        Bitte {
            system: "s".into(),
            nachrichten: vec![Nachricht::nutzer("Frage")],
            werkzeuge: vec![WerkzeugDef {
                name: "lies".into(),
                beschreibung: "liest".into(),
                schema: json!({"type": "object"}),
            }],
            wahl,
        }
    }

    #[test]
    fn a_tool_is_never_forced() {
        let a = anfrage_aus(&bitte(Wahl::Auto));
        assert_eq!(a.tool_choice.as_ref().unwrap()["type"], "auto");
        assert_eq!(
            a.tool_choice.as_ref().unwrap()["disable_parallel_tool_use"],
            true
        );
        let p = anfrage_aus(&bitte(Wahl::Parallel));
        assert_eq!(p.tool_choice, Some(json!({"type": "auto"})));
        let k = anfrage_aus(&bitte(Wahl::Keine));
        assert_eq!(k.tool_choice.as_ref().unwrap()["type"], "none");
        assert_eq!(
            a.tools.as_ref().unwrap()[0]["input_schema"]["type"],
            "object"
        );
    }

    #[test]
    fn without_tools_there_is_no_choice_at_all() {
        let mut b = bitte(Wahl::Auto);
        b.werkzeuge.clear();
        let a = anfrage_aus(&b);
        assert!(a.tools.is_none() && a.tool_choice.is_none());
    }

    #[test]
    fn a_tool_round_goes_back_as_the_provider_wants_it() {
        let roh = json!([{"type": "thinking", "thinking": "x", "signature": "y"}]);
        let b = Bitte {
            nachrichten: vec![
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: Vec::new(),
                    roh: Some(roh.clone()),
                },
                Nachricht {
                    rolle: Rolle::Nutzer,
                    teile: vec![Teil::Ergebnis {
                        id: "t1".into(),
                        text: "ok".into(),
                        fehler: true,
                    }],
                    roh: None,
                },
            ],
            ..bitte(Wahl::Auto)
        };
        let a = anfrage_aus(&b);
        assert_eq!(a.messages[0]["content"], roh);
        assert_eq!(a.messages[1]["content"][0]["is_error"], true);
        assert_eq!(a.messages[1]["content"][0]["tool_use_id"], "t1");
    }

    #[test]
    fn foreign_raw_falls_back_to_teile_instead_of_emitting_invalid_blocks() {
        let aufruf = WerkzeugAufruf {
            id: "c1".into(),
            name: "lies".into(),
            eingabe: json!({"id": "x"}),
        };
        let b = Bitte {
            nachrichten: vec![
                // OpenAI raw items must not be sent verbatim to Anthropic.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Antwort".into()), Teil::Aufruf(aufruf.clone())],
                    roh: Some(json!([
                        {"type": "reasoning", "id": "rs_1", "encrypted_content": "enc"},
                        {"type": "function_call", "call_id": "c1", "name": "lies", "arguments": "{\"id\":\"x\"}"},
                    ])),
                },
                // Gemini raw parts (no `type` field) must fall back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Von Gemini".into())],
                    roh: Some(json!([
                        {"text": "Von Gemini"},
                        {"functionCall": {"name": "lies", "args": {"id": "x"}}},
                    ])),
                },
                // Empty array or non-array raw falls back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Leer".into())],
                    roh: Some(json!([])),
                },
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Kein Array".into())],
                    roh: Some(json!({"type": "text", "text": "Objekt"})),
                },
                // Valid Anthropic blocks (all four schema types) pass through verbatim.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text(" ignoriert ".into())],
                    roh: Some(json!([
                        {"type": "thinking", "thinking": "t", "signature": "sig"},
                        {"type": "redacted_thinking", "data": "enc"},
                        {"type": "text", "text": "Original"},
                        {"type": "tool_use", "id": "t1", "name": "lies", "input": {}},
                    ])),
                },
            ],
            ..bitte(Wahl::Auto)
        };
        let a = anfrage_aus(&b);
        assert_eq!(
            a.messages[0]["content"],
            json!([
                {"type": "text", "text": "Antwort"},
                {"type": "tool_use", "id": "c1", "name": "lies", "input": {"id": "x"}},
            ])
        );
        assert_eq!(
            a.messages[1]["content"],
            json!([{"type": "text", "text": "Von Gemini"}])
        );
        assert_eq!(
            a.messages[2]["content"],
            json!([{"type": "text", "text": "Leer"}])
        );
        assert_eq!(
            a.messages[3]["content"],
            json!([{"type": "text", "text": "Kein Array"}])
        );
        assert_eq!(a.messages[4]["content"][0]["type"], "thinking");
        assert_eq!(a.messages[4]["content"][1]["type"], "redacted_thinking");
        assert_eq!(a.messages[4]["content"][2]["text"], "Original");
        assert_eq!(a.messages[4]["content"][3]["type"], "tool_use");
    }

    #[test]
    fn a_picture_is_a_block_of_its_own() {
        let b = Bitte {
            nachrichten: vec![Nachricht {
                rolle: Rolle::Nutzer,
                teile: vec![Teil::Bild {
                    medientyp: "image/jpeg".into(),
                    daten: "AAAA".into(),
                }],
                roh: None,
            }],
            ..bitte(Wahl::Auto)
        };
        let a = anfrage_aus(&b);
        assert_eq!(
            a.messages[0]["content"][0]["source"]["media_type"],
            "image/jpeg"
        );
    }

    #[test]
    fn an_answer_names_all_its_calls_and_keeps_the_raw_blocks() {
        let z = zug_aus(Antwort {
            modell: "m".into(),
            text: "t".into(),
            inhalt: vec![
                json!({"type": "text", "text": "t"}),
                json!({"type": "tool_use", "id": "a", "name": "lies", "input": {"id": "x"}}),
                json!({"type": "tool_use", "id": "b", "name": "suche", "input": {}}),
            ],
            werkzeug: None,
            stop: StopGrund::ToolUse,
            verbrauch: Default::default(),
        });
        assert_eq!(z.stop, Stop::Werkzeug);
        assert_eq!(z.aufrufe.len(), 2);
        assert_eq!(z.aufrufe[0].eingabe["id"], "x");
        assert_eq!(z.roh.unwrap().as_array().unwrap().len(), 3);
    }

    struct KostenloserAnbieter;

    impl Anbieter for KostenloserAnbieter {
        fn modell_name(&self) -> &str {
            "gpt-6.1-sol"
        }

        fn antwort_grenze(&self) -> u32 {
            1024
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            100
        }

        fn kostet(&self) -> bool {
            false
        }

        fn sende_bitte(
            &self,
            _bitte: &Bitte,
            text: &mut (dyn FnMut(&str) + Send),
        ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
            text("ok");
            async {
                Ok(Zug {
                    modell: "gpt-6.1-sol".into(),
                    text: "ok".into(),
                    aufrufe: Vec::new(),
                    stop: Stop::Ende,
                    verbrauch: Default::default(),
                    roh: None,
                })
            }
        }
    }

    /// Streams 40 bytes of text, then never ends.
    struct Haengt;

    impl Anbieter for Haengt {
        fn modell_name(&self) -> &str {
            "claude-opus-5-5"
        }

        fn antwort_grenze(&self) -> u32 {
            4096
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            1000
        }

        fn sende_bitte(
            &self,
            _bitte: &Bitte,
            text: &mut (dyn FnMut(&str) + Send),
        ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
            text(&"x".repeat(40));
            std::future::pending()
        }
    }

    #[tokio::test]
    async fn a_call_cut_off_is_billed_with_what_streamed_not_the_worst_case() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let mut warnungen = Vec::new();
        let mut out = String::new();
        let b = bitte(Wahl::Auto);
        let mut zeigen = |s: &str| out.push_str(s);
        let lauf = bezahlt(
            &Haengt,
            &v,
            "frei",
            1,
            None,
            &b,
            &mut zeigen,
            &mut warnungen,
        );
        // What a question in between does: the round is dropped mid-stream.
        tokio::select! {
            biased;
            _ = lauf => unreachable!("it never ends"),
            () = tokio::task::yield_now() => {}
        }
        assert_eq!(out.len(), 40);
        let gestreamt = Verbrauch {
            tokens_ein: 1000,
            tokens_aus: 10,
            ..Verbrauch::default()
        };
        let erwartet = gestreamt.kosten_usd("claude-opus-5-5");
        let ausgegeben = ki::ausgegeben_usd(&v).unwrap();
        assert!(
            (ausgegeben - erwartet).abs() < 1e-9,
            "{ausgegeben} statt {erwartet}"
        );
    }

    /// Streams 40 bytes on a 65k-token prompt with warm cache prefix, then hangs.
    struct HaengtWarm;

    impl Anbieter for HaengtWarm {
        fn modell_name(&self) -> &str {
            "claude-opus-5-5"
        }

        fn antwort_grenze(&self) -> u32 {
            4096
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            65_000
        }

        fn sende_bitte(
            &self,
            _bitte: &Bitte,
            text: &mut (dyn FnMut(&str) + Send),
        ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
            text(&"x".repeat(40));
            std::future::pending()
        }
    }

    /// #2028: aborting with a cold cache (even with tools) books the full conservative uncached
    /// estimate; aborting with a proven warm cache prefix splits into cached read + uncached tail.
    #[tokio::test]
    async fn aborted_stream_only_credits_proven_warm_cache_prefix() {
        // Cold cache (warmer_praefix == 0, with tools): full 65k uncached estimate.
        let dir_kalt = tempfile::tempdir().unwrap();
        let v_kalt = Vault::init(dir_kalt.path()).unwrap();
        v_kalt.set_device("pc").unwrap();
        let mut warnungen = Vec::new();
        let mut out = String::new();
        let b = bitte(Wahl::Auto);
        let mut zeigen = |s: &str| out.push_str(s);
        let lauf = bezahlt(
            &HaengtWarm,
            &v_kalt,
            "frei",
            1,
            None,
            &b,
            &mut zeigen,
            &mut warnungen,
        );
        tokio::select! {
            biased;
            _ = lauf => unreachable!("it never ends"),
            () = tokio::task::yield_now() => {}
        }
        let events_kalt = lern_core::log::read_all(&v_kalt.path("ausgaben"))
            .unwrap()
            .events;
        let fertig_kalt = events_kalt
            .iter()
            .rev()
            .find(|e| e.get("zustand").and_then(Value::as_str) == Some("fertig"))
            .expect("aborted cold call writes closing expense event");
        assert_eq!(fertig_kalt["tokens_ein"].as_u64(), Some(65_000));
        assert!(fertig_kalt.get("tokens_cache_lesen").is_none());

        // Proven warm prefix (e.g. round 2 after provider reported 64k cached in round 1).
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let mut warnungen = Vec::new();
        let mut out = String::new();
        let mut zeigen = |s: &str| out.push_str(s);
        let lauf = bezahlt_mit_praefix(
            &HaengtWarm,
            &v,
            "frei",
            1,
            None,
            &b,
            64_000,
            &mut zeigen,
            &mut warnungen,
        );
        tokio::select! {
            biased;
            _ = lauf => unreachable!("it never ends"),
            () = tokio::task::yield_now() => {}
        }
        assert_eq!(out.len(), 40);
        let events = lern_core::log::read_all(&v.path("ausgaben"))
            .unwrap()
            .events;
        let fertig = events
            .iter()
            .rev()
            .find(|e| e.get("zustand").and_then(Value::as_str) == Some("fertig"))
            .expect("aborted call writes closing expense event");
        assert_eq!(fertig["tokens_cache_lesen"].as_u64(), Some(64_000));
        assert_eq!(fertig["tokens_ein"].as_u64(), Some(1_000));

        let voll_uncached = Verbrauch {
            tokens_ein: 65_000,
            tokens_aus: 10,
            ..Verbrauch::default()
        }
        .kosten_usd("claude-opus-5-5");
        let ausgegeben = ki::ausgegeben_usd(&v).unwrap();
        assert!(
            ausgegeben < voll_uncached * 0.25,
            "aborted warm-cache stream cost {ausgegeben} should be far below uncached {voll_uncached}"
        );
    }

    #[tokio::test]
    async fn free_provider_skips_budget_reservation_and_expense_log() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        ki::setze_budget(&v, 0.0).unwrap();

        let mut warnungen = Vec::new();
        let mut out = String::new();
        let (zug, kosten) = bezahlt(
            &KostenloserAnbieter,
            &v,
            "frei",
            1,
            None,
            &bitte(Wahl::Auto),
            &mut |s| out.push_str(s),
            &mut warnungen,
        )
        .await
        .unwrap();

        assert_eq!(zug.text, "ok");
        assert_eq!(out, "ok");
        assert_eq!(kosten, 0.0);
        assert!(warnungen.is_empty());
        assert!(lern_core::log::read_all(&v.path("ausgaben"))
            .unwrap()
            .events
            .is_empty());
    }

    #[tokio::test]
    async fn paid_provider_is_blocked_before_call_when_budget_is_zero() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        ki::setze_budget(&v, 0.0).unwrap();

        let mut warnungen = Vec::new();
        let res = bezahlt(
            &Haengt,
            &v,
            "frei",
            1,
            None,
            &bitte(Wahl::Auto),
            &mut |_| panic!("provider must not stream when budget is exhausted"),
            &mut warnungen,
        )
        .await;
        assert!(matches!(
            res,
            Err(TutorFehler::Ki(ki::KiFehler::Budget { .. }))
        ));
        assert!(lern_core::log::read_all(&v.path("ausgaben"))
            .unwrap()
            .events
            .is_empty());
    }
}
