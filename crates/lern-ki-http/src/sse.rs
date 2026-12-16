//! Server-sent events of the Messages API, collected into an [`Antwort`].
//! Kept free of I/O so the parser can be fed byte chunks from anywhere.

use lern_core::ki::Verbrauch;
use serde_json::{json, Value};

use crate::{Antwort, HttpFehler, StopGrund, Werkzeugaufruf};

enum Block {
    Text(String),
    Werkzeug {
        id: String,
        name: String,
        json: String,
    },
    /// Reasoning of the model: never shown, but a tool round must hand it back
    /// unchanged with the turn that holds the `tool_use`.
    Denken {
        denken: String,
        signatur: String,
    },
    /// Encrypted reasoning, handed back the same way.
    Verdeckt(String),
    /// Future block types: not shown, not sent back.
    Andere,
}

#[derive(Default)]
pub(crate) struct SseLeser {
    puffer: Vec<u8>,
    event: Option<String>,
    data: String,
}

impl SseLeser {
    pub(crate) fn leer(&self) -> bool {
        self.puffer.is_empty()
    }

    pub(crate) fn fuettern(&mut self, bytes: &[u8]) {
        self.puffer.extend_from_slice(bytes);
    }

    pub(crate) fn naechstes(&mut self) -> Result<Option<(Option<String>, String)>, &'static str> {
        while let Some(pos) = self.puffer.iter().position(|&b| b == b'\n') {
            let zeile: Vec<u8> = self.puffer.drain(..=pos).collect();
            let zeile = String::from_utf8(zeile).map_err(|_| "Zeile ist kein UTF-8")?;
            let zeile = zeile.trim_end_matches(['\n', '\r']);
            if zeile.is_empty() {
                let data = std::mem::take(&mut self.data);
                let event = self.event.take();
                if !data.is_empty() {
                    return Ok(Some((event, data)));
                }
            } else if !zeile.starts_with(':') {
                let (feld, wert) = zeile.split_once(':').unwrap_or((zeile, ""));
                let wert = wert.strip_prefix(' ').unwrap_or(wert);
                match feld {
                    "event" => self.event = Some(wert.to_string()),
                    "data" => {
                        if !self.data.is_empty() {
                            self.data.push('\n');
                        }
                        self.data.push_str(wert);
                    }
                    _ => {}
                }
            }
        }
        Ok(None)
    }
}

/// What every collector of a stream counts for the bill (Messages, Responses, Gemini).
pub(crate) struct Zaehler {
    max_tokens: u32,
    pub(crate) gestartet: bool,
    pub(crate) ausgabe_gemeldet: bool,
    pub(crate) verbrauch: Verbrauch,
}

impl Zaehler {
    pub(crate) fn neu(max_tokens: u32) -> Self {
        Zaehler {
            max_tokens,
            gestartet: false,
            ausgabe_gemeldet: false,
            verbrauch: Verbrauch::default(),
        }
    }

    /// Once the call has started, input is billed; without a final count the
    /// output is taken as `max_tokens`, the worst case.
    pub(crate) fn bisher(&self) -> Option<Verbrauch> {
        self.gestartet.then(|| {
            let mut v = self.verbrauch;
            if !self.ausgabe_gemeldet {
                v.tokens_aus = u64::from(self.max_tokens);
            }
            v
        })
    }

    /// Cut off: before the start it is unknown whether anything was billed.
    pub(crate) fn abbruch(&self, meldung: &str) -> HttpFehler {
        HttpFehler::Stream {
            meldung: meldung.to_string(),
            verbrauch: self.bisher(),
        }
    }

    /// The provider itself reported the failure: before the answer began nothing was billed.
    pub(crate) fn fehler(&self, meldung: &str) -> HttpFehler {
        HttpFehler::Stream {
            meldung: meldung.to_string(),
            verbrauch: Some(self.bisher().unwrap_or_default()),
        }
    }
}

pub struct Sammler {
    sse: SseLeser,
    modell: String,
    z: Zaehler,
    bloecke: Vec<Block>,
    stop: Option<String>,
    fertig: bool,
    vorab: Option<Vorab>,
    lebenszeichen: Option<Lebenszeichen>,
}

/// Mitspielen over the API (TW2): gets the ID of a `brett_block` call and its input as far as it
/// has streamed, after each piece. The caller decides what of it can play already.
pub type Vorab = std::sync::Arc<dyn Fn(&str, &str) + Send + Sync>;

/// Heartbeat from an active stream (SSE event / thinking / tool JSON) while no visible text arrives (LV1982).
pub type Lebenszeichen = std::sync::Arc<dyn Fn() + Send + Sync>;

/// The tool whose input streams piece by piece when [`Vorab`] is set (`eager_input_streaming`).
pub const VORAB_WERKZEUG: &str = "brett_block";

impl Sammler {
    pub fn neu(modell: &str, max_tokens: u32) -> Self {
        Sammler {
            sse: SseLeser::default(),
            modell: modell.to_string(),
            z: Zaehler::neu(max_tokens),
            bloecke: Vec::new(),
            stop: None,
            fertig: false,
            vorab: None,
            lebenszeichen: None,
        }
    }

    /// [`Sammler::neu`] that hands each piece of a `brett_block` input to `vorab`.
    pub fn mit_vorab(mut self, vorab: Option<Vorab>) -> Self {
        self.vorab = vorab;
        self
    }

    /// Notifies `lebenszeichen` on each processed SSE event (thinking, tool JSON, pings, etc.).
    pub fn mit_lebenszeichen(mut self, lebenszeichen: Option<Lebenszeichen>) -> Self {
        self.lebenszeichen = lebenszeichen;
        self
    }

    /// Feeds one chunk of the body; complete lines are processed.
    pub fn stueck(
        &mut self,
        bytes: &[u8],
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        self.sse.fuettern(bytes);
        while let Some((event, data)) = self.sse.naechstes().map_err(|m| self.abbruch(m))? {
            self.ereignis(event.as_deref(), &data, text)?;
            if let Some(l) = &self.lebenszeichen {
                l();
            }
        }
        Ok(())
    }

    fn ereignis(
        &mut self,
        event: Option<&str>,
        data: &str,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        let v: Value =
            serde_json::from_str(data).map_err(|_| self.abbruch("kaputte Zeile im Datenstrom"))?;
        let typ = v["type"].as_str().or(event).unwrap_or("");
        match typ {
            "message_start" => {
                self.z.gestartet = true;
                let m = &v["message"];
                if let Some(modell) = m["model"].as_str() {
                    self.modell = modell.to_string();
                }
                self.usage(&m["usage"]);
            }
            "content_block_start" => {
                /// Upper bound for `content_block_start.index` so a corrupt stream cannot trigger OOM.
                const MAX_BLOECKE: usize = 1024;
                let i = v["index"].as_u64().unwrap_or(self.bloecke.len() as u64);
                let Some(i) = usize::try_from(i).ok().filter(|&idx| idx < MAX_BLOECKE) else {
                    return Err(self.abbruch("ungültiger Block-Index im Datenstrom"));
                };
                let b = &v["content_block"];
                let block = match b["type"].as_str() {
                    Some("text") => Block::Text(b["text"].as_str().unwrap_or("").to_string()),
                    Some("tool_use") => Block::Werkzeug {
                        id: b["id"].as_str().unwrap_or("").to_string(),
                        name: b["name"].as_str().unwrap_or("").to_string(),
                        json: String::new(),
                    },
                    Some("thinking") => Block::Denken {
                        denken: b["thinking"].as_str().unwrap_or("").to_string(),
                        signatur: b["signature"].as_str().unwrap_or("").to_string(),
                    },
                    Some("redacted_thinking") => {
                        Block::Verdeckt(b["data"].as_str().unwrap_or("").to_string())
                    }
                    _ => Block::Andere,
                };
                while self.bloecke.len() < i {
                    self.bloecke.push(Block::Andere);
                }
                if i < self.bloecke.len() {
                    self.bloecke[i] = block;
                } else {
                    self.bloecke.push(block);
                }
            }
            "content_block_delta" => {
                let i = v["index"].as_u64().unwrap_or(0) as usize;
                let d = &v["delta"];
                match (self.bloecke.get_mut(i), d["type"].as_str()) {
                    (Some(Block::Text(t)), Some("text_delta")) => {
                        let stueck = d["text"].as_str().unwrap_or("");
                        t.push_str(stueck);
                        text(stueck);
                    }
                    (Some(Block::Werkzeug { id, name, json }), Some("input_json_delta")) => {
                        json.push_str(d["partial_json"].as_str().unwrap_or(""));
                        if let Some(v) = self.vorab.as_ref().filter(|_| name == VORAB_WERKZEUG) {
                            v(id, json);
                        }
                    }
                    (Some(Block::Denken { denken, .. }), Some("thinking_delta")) => {
                        denken.push_str(d["thinking"].as_str().unwrap_or(""));
                    }
                    (Some(Block::Denken { signatur, .. }), Some("signature_delta")) => {
                        signatur.push_str(d["signature"].as_str().unwrap_or(""));
                    }
                    _ => {}
                }
            }
            "message_delta" => {
                if let Some(s) = v["delta"]["stop_reason"].as_str() {
                    self.stop = Some(s.to_string());
                }
                // message_start carries a placeholder; only a delta is final.
                self.z.ausgabe_gemeldet |= v["usage"]["output_tokens"].is_u64();
                self.usage(&v["usage"]);
            }
            "message_stop" => self.fertig = true,
            "error" => {
                return Err(HttpFehler::Api {
                    typ: v["error"]["type"].as_str().unwrap_or("error").to_string(),
                    meldung: v["error"]["message"].as_str().unwrap_or("").to_string(),
                    // Reported by the provider: before `message_start` nothing was billed.
                    verbrauch: Some(self.z.bisher().unwrap_or_default()),
                });
            }
            // ping, content_block_stop and unknown events
            _ => {}
        }
        Ok(())
    }

    fn usage(&mut self, u: &Value) {
        let v = &mut self.z.verbrauch;
        if let Some(n) = u["input_tokens"].as_u64() {
            v.tokens_ein = n;
        }
        if let Some(n) = u["output_tokens"].as_u64() {
            v.tokens_aus = n;
        }
        if let Some(n) = u["cache_read_input_tokens"].as_u64() {
            v.tokens_cache_lesen = Some(n);
        }
        if let Some(n) = u["cache_creation_input_tokens"].as_u64() {
            v.tokens_cache_schreiben = Some(n);
        }
        if let Some(n) = u["thinking_tokens"]
            .as_u64()
            .or_else(|| u["reasoning_tokens"].as_u64())
        {
            v.tokens_denken = Some(n);
        }
    }

    pub fn abbruch(&self, meldung: &str) -> HttpFehler {
        self.z.abbruch(meldung)
    }

    /// End of the body: only a stream with `message_stop` is complete.
    pub fn ende(mut self) -> Result<Antwort, HttpFehler> {
        if !self.sse.leer() || !self.fertig {
            return Err(self.abbruch("Verbindung vor dem Ende abgebrochen"));
        }
        let stop = StopGrund::aus(self.stop.as_deref().unwrap_or(""));
        let mut text = String::new();
        let mut inhalt = Vec::new();
        let mut werkzeug = None;
        for b in std::mem::take(&mut self.bloecke) {
            match b {
                Block::Text(t) => {
                    if !t.is_empty() {
                        text.push_str(&t);
                        inhalt.push(json!({"type": "text", "text": t}));
                    }
                }
                Block::Werkzeug { id, name, json } => {
                    let eingabe: Value = match serde_json::from_str(&json) {
                        Ok(e) => e,
                        _ if json.trim().is_empty() => json!({}),
                        // Cut off at the limit the block is half written: the answer still counts,
                        // the caller sees the stop reason and never runs it.
                        _ if stop == StopGrund::MaxTokens => json!({}),
                        // Streamed piece by piece the API no longer checks the input (TW2): the
                        // tool refuses the empty call and the model writes it again.
                        _ if self.vorab.is_some() && name == VORAB_WERKZEUG => json!({}),
                        _ => return Err(self.abbruch("unvollständige Werkzeug-Eingabe")),
                    };
                    inhalt.push(
                        json!({"type": "tool_use", "id": id, "name": name, "input": eingabe}),
                    );
                    if werkzeug.is_none() {
                        werkzeug = Some(Werkzeugaufruf { id, name, eingabe });
                    }
                }
                // Without a signature the API would refuse the block.
                Block::Denken { denken, signatur } if !signatur.is_empty() => inhalt
                    .push(json!({"type": "thinking", "thinking": denken, "signature": signatur})),
                Block::Verdeckt(daten) if !daten.is_empty() => {
                    inhalt.push(json!({"type": "redacted_thinking", "data": daten}));
                }
                Block::Denken { .. } | Block::Verdeckt(_) | Block::Andere => {}
            }
        }
        Ok(Antwort {
            modell: self.modell,
            text,
            inhalt,
            werkzeug,
            stop,
            verbrauch: self.z.verbrauch,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{GeminiSammler, OpenAiSammler};

    #[test]
    fn an_error_before_the_answer_began_is_billed_with_nothing() {
        let null = Some(Verbrauch::default());
        let mut a = Sammler::neu("claude-opus-5-5", 4096);
        let e = a
            .stueck(
                b"event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\"}}\n\n",
                &mut |_| {},
            )
            .unwrap_err();
        assert_eq!(e.verbrauch(), null);
        let mut o = OpenAiSammler::neu("gpt-6.1-sol", 4096);
        let e = o
            .stueck(
                b"event: error\ndata: {\"error\":{\"message\":\"weg\"}}\n\n",
                &mut |_| {},
            )
            .unwrap_err();
        assert_eq!(e.verbrauch(), null);
        let mut g = GeminiSammler::neu("gemini-4-argon", 4096);
        let e = g
            .stueck(b"data: {\"error\":{\"message\":\"weg\"}}\n\n", &mut |_| {})
            .unwrap_err();
        assert_eq!(e.verbrauch(), null);
        // A connection cut before the start may still be billed: the worst case stays.
        let a = Sammler::neu("claude-opus-5-5", 4096);
        assert_eq!(a.abbruch("weg").verbrauch(), None);
    }
}

#[cfg(test)]
mod vorab_tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    fn zeile(v: Value) -> Vec<u8> {
        format!("data: {v}\n\n").into_bytes()
    }

    /// TW2: each piece of a `brett_block` input goes to the hook as far as it came; other tools not.
    #[test]
    fn the_pieces_of_a_block_go_to_the_hook_and_a_broken_one_is_refused_by_the_tool() {
        let gesehen = Arc::new(Mutex::new(Vec::new()));
        let g = Arc::clone(&gesehen);
        let hook: Vorab = Arc::new(move |id: &str, json: &str| {
            g.lock().unwrap().push(format!("{id}:{json}"));
        });
        let mut s = Sammler::neu("claude-opus-5-5", 4096).mit_vorab(Some(hook));
        let mut nichts = |_: &str| {};
        for v in [
            json!({"type": "message_start", "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 3}}}),
            json!({"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "a", "name": "suche"}}),
            json!({"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": "{}"}}),
            json!({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "b", "name": "brett_block"}}),
            json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"block\": "}}),
            json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"art\": "}}),
            json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 9}}),
            json!({"type": "message_stop"}),
        ] {
            s.stueck(&zeile(v), &mut nichts).unwrap();
        }
        assert_eq!(
            *gesehen.lock().unwrap(),
            ["b:{\"block\": ", "b:{\"block\": {\"art\": "]
        );
        // Streamed eagerly the input is unchecked: the tool gets `{}` and refuses it.
        let a = s.ende().unwrap();
        assert_eq!(a.inhalt[1]["input"], json!({}));
    }

    /// TW2: only with a hook does `brett_block` stream eagerly; every other tool stays as it was.
    #[test]
    fn only_the_block_streams_eagerly_and_only_with_a_hook() {
        let anfrage = crate::Anfrage {
            system: "s".into(),
            messages: vec![json!({"role": "user", "content": "x"})],
            tools: Some(json!([{"name": "suche"}, {"name": "brett_block"}])),
            tool_choice: None,
        };
        let ohne = crate::Client::neu("k", crate::Konfig::default()).unwrap();
        assert!(ohne.body(&anfrage)["tools"][1]
            .get("eager_input_streaming")
            .is_none());
        let mit = ohne.mit_vorab(Arc::new(|_: &str, _: &str| {}));
        let b = mit.body(&anfrage);
        assert_eq!(b["tools"][1]["eager_input_streaming"], true);
        assert!(b["tools"][0].get("eager_input_streaming").is_none());
    }

    /// LV1982: thinking chunks, tool input deltas and pings fire the heartbeat hook without visible text.
    #[test]
    fn non_text_sse_events_fire_heartbeat_without_emitting_text() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let zaehler = Arc::new(AtomicUsize::new(0));
        let z = Arc::clone(&zaehler);
        let hook: Lebenszeichen = Arc::new(move || {
            z.fetch_add(1, Ordering::SeqCst);
        });
        let mut s = Sammler::neu("claude-opus-5-5", 4096).mit_lebenszeichen(Some(hook));
        let mut gestreamt = String::new();
        for v in [
            json!({"type": "message_start", "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 3}}}),
            json!({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
            json!({"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "Rechne nach..."}}),
            json!({"type": "ping"}),
            json!({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "t1", "name": "erklaer_bauen"}}),
            json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"titel\":\"A\"}"}}),
            json!({"type": "message_stop"}),
        ] {
            s.stueck(&zeile(v), &mut |t| gestreamt.push_str(t)).unwrap();
        }
        assert!(gestreamt.is_empty());
        assert_eq!(zaehler.load(Ordering::SeqCst), 7);
    }

    #[test]
    fn huge_block_index_is_rejected_without_oom() {
        let mut s = Sammler::neu("claude-opus-5-5", 1024);
        let payload = br#"event: content_block_start
data: {"type":"content_block_start","index":1000000000,"content_block":{"type":"text","text":""}}

"#;
        let err = s.stueck(payload, &mut |_| {}).unwrap_err();
        assert!(matches!(err, HttpFehler::Stream { .. }), "{err:?}");
    }
}
