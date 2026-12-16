//! The measurement of one turn of Gemini Live (TE5), in the same fields the other connections
//! write: `dauer_ms`, `erstes_wort_ms`, `werkzeug_runden`, `aufrufe`, `runden` (with
//! `kontext_tokens`). The connection hands in what it sees, with the time in ms from the start of
//! the turn; the result is the [`Messung`] for the line of the answer. No clock in here, so a
//! staged turn is tested to the millisecond.

use super::frei::{Aufrufzeit, Messung, Rundenzeit};

#[derive(Debug, Default)]
pub struct LiveZug {
    erstes_wort_ms: Option<u32>,
    werkzeug_runden: u32,
    aufrufe: Vec<Aufrufzeit>,
    runden: Vec<Rundenzeit>,
    /// The end of the last round, where the next one starts.
    letzte_ende: u32,
}

impl LiveZug {
    /// The model said its first words (only the first counts).
    pub fn gesagt(&mut self, ms: u32) {
        self.erstes_wort_ms.get_or_insert(ms);
    }

    /// It asked for tools at `start_ms` and every one was answered at `ende_ms`: one round with
    /// tools, one call per tool (they share the time, the connection answers them together).
    pub fn werkzeuge(&mut self, namen: &[String], start_ms: u32, ende_ms: u32, abgelehnt: &[bool]) {
        if namen.is_empty() {
            return;
        }
        self.werkzeug_runden += 1;
        for (i, name) in namen.iter().enumerate() {
            self.aufrufe.push(Aufrufzeit {
                werkzeug: name.clone(),
                start_ms,
                fertig_ms: Some(ende_ms),
                vorab_ms: Vec::new(),
                abgelehnt: abgelehnt.get(i).copied().unwrap_or(false),
            });
        }
    }

    /// The server reported what the model read and wrote: one round of the model, from the end of
    /// the one before (or the start of the turn) to now.
    pub fn verbrauch(
        &mut self,
        ms: u32,
        kontext_tokens: u64,
        aus_tokens: u64,
        cache_treffer: Option<u64>,
        thinking_tokens: Option<u64>,
    ) {
        self.runden.push(Rundenzeit {
            start_ms: self.letzte_ende,
            ende_ms: ms.max(self.letzte_ende),
            kontext_tokens,
            aus_tokens,
            cache_treffer,
            thinking_tokens,
            werkzeuge: Vec::new(),
        });
        self.letzte_ende = ms.max(self.letzte_ende);
    }

    /// The line of the answer: `dauer_ms` from the start of the turn to now, the model the
    /// session ran on as reported.
    pub fn messung(self, dauer_ms: u32, gemeldet: &str) -> Messung {
        let erste_kachel_ms = super::frei::erste_kachel(&self.aufrufe);
        let cache_treffer = super::frei::summe_opt(self.runden.iter().map(|r| r.cache_treffer));
        let thinking_tokens = super::frei::summe_opt(self.runden.iter().map(|r| r.thinking_tokens));
        Messung {
            zeiten: true,
            gemeldet: Some(gemeldet.to_string()),
            dauer_ms,
            erstes_wort_ms: self.erstes_wort_ms,
            werkzeug_runden: self.werkzeug_runden,
            aufrufe: self.aufrufe,
            runden: self.runden,
            erste_kachel_ms,
            kontext_ms: None,
            cache_treffer,
            thinking_tokens,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_staged_turn_of_gemini_becomes_the_fields_of_the_other_connections() {
        let mut z = LiveZug::default();
        // He asked a question; the model called two tools, then spoke, the server reported twice.
        z.werkzeuge(
            &["wo_bin_ich".into(), "brett_lege".into()],
            400,
            1_100,
            &[false, true],
        );
        z.verbrauch(1_200, 41_000, 80, Some(30_000), Some(40));
        z.gesagt(1_500);
        z.gesagt(1_900);
        z.verbrauch(3_000, 41_500, 260, Some(35_000), None);
        let m = z.messung(3_200, "gemini-live");
        assert!(m.zeiten);
        assert_eq!(m.gemeldet.as_deref(), Some("gemini-live"));
        assert_eq!(
            (m.dauer_ms, m.erstes_wort_ms, m.werkzeug_runden),
            (3_200, Some(1_500), 1)
        );
        assert_eq!(m.cache_treffer, Some(65_000));
        assert_eq!(m.thinking_tokens, Some(40));
        assert_eq!(m.aufrufe.len(), 2);
        assert_eq!(m.aufrufe[0].werkzeug, "wo_bin_ich");
        assert_eq!(
            (m.aufrufe[0].start_ms, m.aufrufe[0].fertig_ms),
            (400, Some(1_100))
        );
        assert!(m.aufrufe[1].abgelehnt);
        assert_eq!(
            json!(m.runden),
            json!([
                {"start_ms": 0, "ende_ms": 1_200, "kontext_tokens": 41_000, "aus_tokens": 80, "cache_treffer": 30_000, "thinking_tokens": 40},
                {"start_ms": 1_200, "ende_ms": 3_000, "kontext_tokens": 41_500, "aus_tokens": 260, "cache_treffer": 35_000},
            ])
        );
    }

    #[test]
    fn a_turn_without_tools_or_usage_still_has_a_line() {
        let mut z = LiveZug::default();
        z.werkzeuge(&[], 5, 9, &[]);
        let m = z.messung(800, "");
        assert!(m.zeiten && m.aufrufe.is_empty() && m.runden.is_empty());
        assert_eq!(
            (
                m.werkzeug_runden,
                m.erstes_wort_ms,
                m.erste_kachel_ms,
                m.cache_treffer,
                m.thinking_tokens
            ),
            (0, None, None, None, None)
        );
    }
}
