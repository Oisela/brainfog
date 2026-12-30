//! NDJSON stream parser for `claude -p --output-format stream-json`.

use std::time::Instant;

use lern_core::skills::{self, Klasse};
use serde_json::Value;

use super::{Aufruf, MCP_KAPUTT, SERVER};

/// What the stream said so far.
#[derive(Debug, Default)]
pub(super) struct Strom {
    pub(super) text: String,
    /// `is_error` and `result` of the last line.
    pub(super) ende: Option<(bool, String)>,
    pub(super) strukturiert: Option<Value>,
    /// The run ended on the output limit (`api_error` of the last line).
    pub(super) zu_lang: bool,
    pub(super) neuer_block: bool,
    /// RM1: the cut of an answer to an action asked for (`redemenge::ansage_zuschnitt`).
    pub(super) ansage: Option<lern_core::ki::Zuschnitt>,
    /// Something stands in the window already.
    pub(super) gezeigt: bool,
    pub(super) geschrieben: bool,
    pub(super) erstes_wort: Option<Instant>,
    pub(super) werkzeug_runden: u32,
    /// Mitspielen (0.8, S5): the `brett_block` call being written, its preview ID and how many
    /// steps went ahead.
    pub(super) block_aufruf: Option<(String, String, usize)>,
    /// What can play of it now, for the app (`bretter::vorab`), with the preview ID.
    pub(super) vorab: Option<(String, Value)>,
    /// Each call with its ID (for its result) and stream index (for its end), 0.8, N3.
    pub(super) aufrufe: Vec<(String, u64, Aufruf)>,
    /// What the CLI said it runs on, from `init` and each `message_start` (MA1).
    pub(super) modell: Option<String>,
    pub(super) cache_treffer: Option<u64>,
    pub(super) thinking_tokens: Option<u64>,
    pub(super) tokens_ein: u64,
    pub(super) tokens_aus: u64,
    /// Buffered follow-up text block `(stream_index, check_repeat, text)` to strip tool-schema
    /// leaks and suppress self-repetition (#2476, #2483).
    pub(super) puffer: Option<(u64, bool, String)>,
    /// Index into `aufrufe` where the current tool round started.
    pub(super) runde_ab: usize,
    /// True after a `tool_result` arrived, so the next `tool_use` advances `runde_ab`.
    pub(super) ergebnis_gesehen: bool,
    /// Previous assistant reply when this turn is a `WEITER_BLOCK` follow-up (AT2505).
    pub(super) vorher_antwort: String,
    /// Formula reference text from the open whiteboard and successful write tool calls in this turn.
    pub(super) formel_referenz: String,
    /// Active write tool call JSON buffer `(stream_index, tool_use_id, json)` for formula capture.
    pub(super) eingabe_puffer: Option<(u64, String, String)>,
    /// Captured JSON input per `tool_use_id` for write calls in this turn.
    pub(super) schreib_eingaben: Vec<(String, String)>,
    /// Active `faehigkeit_holen` JSON buffer `(stream_index, tool_use_id, json)` (PA3/PA6).
    pub(super) holen_puffer: Option<(u64, String, String)>,
    /// Captured JSON input per `tool_use_id` for `faehigkeit_holen` calls in this turn.
    pub(super) holen_eingaben: Vec<(String, String)>,
    /// Skill names successfully fetched via `faehigkeit_holen` in this turn.
    pub(super) geholt: Vec<String>,
    /// True when a follow-up text block was intentionally suppressed as a duplicate/wrap-up.
    pub(super) wiederholung_unterdrueckt: bool,
}

impl Strom {
    fn merke_modell(&mut self, m: &Value) {
        if let Some(m) = m.as_str().filter(|m| !m.trim().is_empty()) {
            self.modell = Some(m.to_string());
        }
    }

    /// The app showed the first `schritte` steps of the block being written.
    pub(super) fn vorab_gezeigt(&mut self, schritte: usize) {
        if let Some((_, _, a)) = self.aufrufe.last_mut() {
            let jetzt = Instant::now();
            a.vorab.resize(schritte.max(a.vorab.len()), jetzt);
        }
    }

    pub(super) fn puffer_leeren(&mut self, stueck: &mut dyn FnMut(&str)) {
        if let Some((_, pruefe_wiederholung, buf)) = self.puffer.take() {
            let sauber = lern_core::dialog::ohne_werkzeug_interna(&buf);
            if sauber.trim().is_empty() {
                return;
            }
            let basis = if self.aufrufe.is_empty() && self.text.trim().is_empty() {
                self.vorher_antwort.as_str()
            } else {
                self.text.as_str()
            };
            if pruefe_wiederholung
                && lern_core::dialog::ist_wiederholung_mit_referenz(
                    basis,
                    &self.formel_referenz,
                    &sauber,
                )
            {
                self.wiederholung_unterdrueckt = true;
            } else {
                self.anhaengen(&sauber, true, stueck);
            }
        }
    }

    fn merke_formel_referenz(&mut self, json_text: &str) {
        if let Ok(v) = serde_json::from_str::<Value>(json_text) {
            let r = lern_core::dialog::json_formel_referenz(&v);
            if !r.is_empty() {
                if !self.formel_referenz.is_empty() {
                    self.formel_referenz.push('\0');
                }
                self.formel_referenz.push_str(&r);
            }
        }
    }

    /// `t` goes to the window, and into the answer that is kept only if `behalten`.
    fn anhaengen(&mut self, t: &str, behalten: bool, stueck: &mut dyn FnMut(&str)) {
        // RM1: an action asked for gets its sentence, not a talk; the cut runs over all blocks.
        if let (true, Some(z)) = (behalten, self.ansage.as_mut()) {
            let neu = std::mem::take(&mut self.neuer_block) && !self.text.is_empty();
            let t = z.stueck(&if neu {
                format!("\n\n{t}")
            } else {
                t.to_string()
            });
            self.text.push_str(&t);
            if !t.trim().is_empty() {
                self.erstes_wort.get_or_insert_with(Instant::now);
            }
            self.gezeigt |= !t.is_empty();
            stueck(&t);
            return;
        }
        if std::mem::take(&mut self.neuer_block) {
            if self.gezeigt {
                stueck("\n\n");
            }
            if behalten && !self.text.is_empty() {
                self.text.push_str("\n\n");
            }
        }
        if behalten {
            self.text.push_str(t);
            if !t.trim().is_empty() {
                self.erstes_wort.get_or_insert_with(Instant::now);
            }
        }
        self.gezeigt |= !t.is_empty();
        stueck(t);
    }

    pub(super) fn zeile(
        &mut self,
        zeile: &str,
        stueck: &mut dyn FnMut(&str),
    ) -> Result<bool, String> {
        // Anything that is not one of its JSON lines is not ours to read.
        let Ok(v) = serde_json::from_str::<Value>(zeile) else {
            return Ok(false);
        };
        match v["type"].as_str() {
            Some("system") if v["subtype"] == "init" => {
                self.merke_modell(&v["model"]);
                let lern = v["mcp_servers"]
                    .as_array()
                    .and_then(|l| l.iter().find(|s| s["name"] == SERVER));
                if lern.is_some_and(|s| s["status"] == "failed") {
                    return Err(MCP_KAPUTT.into());
                }
            }
            // Only the tutor itself speaks into the window, no subagent.
            Some("stream_event") if v["parent_tool_use_id"].is_null() => {
                let e = &v["event"];
                match e["type"].as_str() {
                    Some("message_start") => self.merke_modell(&e["message"]["model"]),
                    Some("content_block_start") if e["content_block"]["type"] == "text" => {
                        self.puffer_leeren(stueck);
                        self.neuer_block = true;
                        let index = e["index"].as_u64().unwrap_or(0);
                        let runde = &self.aufrufe[self.runde_ab..];
                        let hatte_fehler = self.aufrufe.iter().any(|(_, _, a)| a.abgelehnt);
                        let nach_schreiben = !runde.is_empty()
                            && runde.iter().all(|(_, _, a)| {
                                !a.abgelehnt
                                    && skills::werkzeug(&a.werkzeug)
                                        .is_some_and(|w| w.klasse != Klasse::Lesen)
                            });
                        let pruefe_weiter_block = self.aufrufe.is_empty()
                            && self.text.trim().is_empty()
                            && !self.vorher_antwort.trim().is_empty();
                        let pruefe_wiederholung = pruefe_weiter_block
                            || (nach_schreiben && lern_core::dialog::ist_substantiell(&self.text));
                        if hatte_fehler || pruefe_wiederholung {
                            self.puffer = Some((index, pruefe_wiederholung, String::new()));
                        }
                    }
                    // Writes need no click here, so every call stands in the window as its own line.
                    Some("content_block_start") if e["content_block"]["type"] == "tool_use" => {
                        self.puffer_leeren(stueck);
                        if std::mem::take(&mut self.ergebnis_gesehen) {
                            self.runde_ab = self.aufrufe.len();
                        }
                        let n = e["content_block"]["name"].as_str().unwrap_or("");
                        let n: String = n
                            .strip_prefix("mcp__lern__")
                            .unwrap_or(n)
                            .chars()
                            .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
                            .collect();
                        let liest = skills::werkzeug(&n).is_some_and(|w| w.klasse == Klasse::Lesen);
                        let art = if liest {
                            "Werkzeug"
                        } else {
                            "Werkzeug schreibt"
                        };
                        self.neuer_block = true;
                        self.geschrieben |= !liest;
                        self.block_aufruf = (n == "brett_block")
                            .then(|| (lern_core::Id::new().to_string(), String::new(), 0));
                        let id = e["content_block"]["id"].as_str().unwrap_or("").to_string();
                        let aufruf = Aufruf {
                            werkzeug: n.clone(),
                            start: Instant::now(),
                            fertig: None,
                            vorab: Vec::new(),
                            abgelehnt: false,
                        };
                        let index = e["index"].as_u64().unwrap_or(0);
                        let anfang = || {
                            e["content_block"]["input"]
                                .as_object()
                                .filter(|o| !o.is_empty())
                                .map(|_| e["content_block"]["input"].to_string())
                                .unwrap_or_default()
                        };
                        if lern_core::dialog::ist_brett_schreibwerkzeug(&n) {
                            self.eingabe_puffer = Some((index, id.clone(), anfang()));
                        } else {
                            self.eingabe_puffer = None;
                        }
                        if n == "faehigkeit_holen" {
                            self.holen_puffer = Some((index, id.clone(), anfang()));
                        } else {
                            self.holen_puffer = None;
                        }
                        self.aufrufe.push((id, index, aufruf));
                        // Only shown: kept in the chat, the model would copy it as text next time
                        // instead of calling the tool (audit 0.6, 8). On the API it is never text.
                        self.anhaengen(&format!("*{art}: `{n}`*"), false, stueck);
                        self.neuer_block = true;
                    }
                    Some("content_block_delta") if e["delta"]["type"] == "text_delta" => {
                        let d = e["delta"]["text"].as_str().unwrap_or("");
                        let index = e["index"].as_u64().unwrap_or(0);
                        if let Some((_, _, buf)) =
                            self.puffer.as_mut().filter(|(i, _, _)| *i == index)
                        {
                            buf.push_str(d);
                        } else {
                            self.anhaengen(d, true, stueck);
                        }
                    }
                    Some("content_block_delta") if e["delta"]["type"] == "input_json_delta" => {
                        let teil = e["delta"]["partial_json"].as_str().unwrap_or("");
                        let index = e["index"].as_u64().unwrap_or(0);
                        if let Some((_, _, buf)) =
                            self.eingabe_puffer.as_mut().filter(|(i, _, _)| *i == index)
                        {
                            buf.push_str(teil);
                        }
                        if let Some((_, _, buf)) =
                            self.holen_puffer.as_mut().filter(|(i, _, _)| *i == index)
                        {
                            buf.push_str(teil);
                        }
                        if let Some((id, json, gespielt)) = &mut self.block_aufruf {
                            json.push_str(teil);
                            let v = lern_core::bretter::vorab::vorab(json);
                            let n = v.as_ref().map_or(0, |v| {
                                v["block"]["schritte"].as_array().map_or(0, Vec::len)
                            });
                            if n > *gespielt {
                                *gespielt = n;
                                self.vorab = v.map(|v| (id.clone(), v));
                            }
                        }
                    }
                    Some("message_delta") if e["delta"]["stop_reason"] == "tool_use" => {
                        self.werkzeug_runden += 1;
                    }
                    Some("content_block_stop") => {
                        if self
                            .puffer
                            .as_ref()
                            .is_some_and(|(i, _, _)| Some(*i) == e["index"].as_u64())
                        {
                            self.puffer_leeren(stueck);
                        }
                        if self
                            .eingabe_puffer
                            .as_ref()
                            .is_some_and(|(i, _, _)| Some(*i) == e["index"].as_u64())
                        {
                            if let Some((_, id, json)) = self.eingabe_puffer.take() {
                                if !json.trim().is_empty() {
                                    self.schreib_eingaben.push((id, json));
                                }
                            }
                        }
                        if self
                            .holen_puffer
                            .as_ref()
                            .is_some_and(|(i, _, _)| Some(*i) == e["index"].as_u64())
                        {
                            if let Some((_, id, json)) = self.holen_puffer.take() {
                                if !json.trim().is_empty() {
                                    self.holen_eingaben.push((id, json));
                                }
                            }
                        }
                        if let Some((_, i, a)) = self.aufrufe.last_mut() {
                            if Some(*i) == e["index"].as_u64() && a.fertig.is_none() {
                                a.fertig = Some(Instant::now());
                            }
                        }
                    }
                    _ => {}
                }
            }
            Some("assistant") if v["parent_tool_use_id"].is_null() => {
                let inhalt = v["message"]["content"].as_array().into_iter().flatten();
                for b in inhalt.filter(|b| b["type"] == "tool_use") {
                    let n = b["name"].as_str().unwrap_or("");
                    let n = n.strip_prefix("mcp__lern__").unwrap_or(n);
                    if n == "faehigkeit_holen" {
                        if let Some(id) = b["id"].as_str().filter(|s| !s.is_empty()) {
                            if !self.holen_eingaben.iter().any(|(i, _)| i == id) {
                                self.holen_eingaben
                                    .push((id.to_string(), b["input"].to_string()));
                            }
                        }
                    }
                }
            }
            Some("user") if v["parent_tool_use_id"].is_null() => {
                let inhalt = v["message"]["content"].as_array().into_iter().flatten();
                for r in inhalt.filter(|r| r["type"] == "tool_result") {
                    self.ergebnis_gesehen = true;
                    let id = r["tool_use_id"].as_str();
                    if r["is_error"] == true {
                        if let Some((_, _, a)) = self
                            .aufrufe
                            .iter_mut()
                            .find(|(i, _, _)| Some(i.as_str()) == id)
                        {
                            a.abgelehnt = true;
                        }
                        if let Some(id) = id {
                            if let Some(pos) = self.holen_eingaben.iter().position(|(i, _)| i == id)
                            {
                                self.holen_eingaben.remove(pos);
                            }
                        }
                    } else if let Some(id) = id {
                        if let Some(pos) = self.schreib_eingaben.iter().position(|(i, _)| i == id) {
                            let (_, json_text) = self.schreib_eingaben.remove(pos);
                            self.merke_formel_referenz(&json_text);
                        }
                        if let Some(pos) = self.holen_eingaben.iter().position(|(i, _)| i == id) {
                            let (_, json_text) = self.holen_eingaben.remove(pos);
                            if let Ok(val) = serde_json::from_str::<Value>(&json_text) {
                                if let Some(name) = val["name"]
                                    .as_str()
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                {
                                    if !self.geholt.iter().any(|g| g == name) {
                                        self.geholt.push(name.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Some("result") => {
                self.puffer_leeren(stueck);
                let r = v["result"].as_str().or(v["subtype"].as_str()).unwrap_or("");
                self.ende = Some((v["is_error"].as_bool().unwrap_or(false), r.to_string()));
                self.strukturiert = v.get("structured_output").cloned().filter(Value::is_object);
                // The CLI resumes a cut answer a few times by itself; this is what it says when
                // that did not help either. As an error the text until then would be lost.
                self.zu_lang = v["api_error"] == "max_output_tokens";
                let u = &v["usage"];
                if let Some(n) = u["cache_read_input_tokens"].as_u64() {
                    self.cache_treffer = Some(n);
                }
                if let Some(n) = u["thinking_tokens"]
                    .as_u64()
                    .or_else(|| u["reasoning_tokens"].as_u64())
                {
                    self.thinking_tokens = Some(n);
                }
                self.tokens_ein = u["input_tokens"].as_u64().unwrap_or(0)
                    + u["cache_read_input_tokens"].as_u64().unwrap_or(0)
                    + u["cache_creation_input_tokens"].as_u64().unwrap_or(0);
                self.tokens_aus = u["output_tokens"].as_u64().unwrap_or(0);
            }
            _ => {}
        }
        Ok(true)
    }
}
