//! Per-round latency and audio diagnostics for the live mode (0.8.14, LV1).
//!
//! Uses one monotonic `Instant` per round so all timestamps stay on a single clock, and appends
//! one JSONL line per round to the device-local log (`<app_data>/live-latenz.jsonl`, never in the
//! vault).

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Instant;

use chrono::Local;
use lern_core::live_log::{schreibe_runde, LiveRunde, WerkzeugZeit};

struct LaufendeRunde {
    start: Instant,
    pfad: PathBuf,
    runde: LiveRunde,
}

impl LaufendeRunde {
    fn seit_ms(&self) -> u64 {
        self.start.elapsed().as_millis() as u64
    }
}

#[derive(Default)]
pub struct LiveMessung {
    aktiv: Mutex<Option<LaufendeRunde>>,
}

impl LiveMessung {
    fn sperre(&self) -> std::sync::MutexGuard<'_, Option<LaufendeRunde>> {
        self.aktiv.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Starts a new round when speech end is detected (`OhrSchritt::Pruefe`). If a previous round
    /// is still open, flushes it first and marks this round as a follow-up.
    pub fn sprachende(&self, pfad: PathBuf, unterlaeufe: (u64, u64)) {
        let vorher = {
            let mut g = self.sperre();
            let alt = g.take().map(|mut r| {
                r.runde.unterlaeufe = unterlaeufe.0;
                r.runde.unterlauf_ms = unterlaeufe.1;
                if r.runde.ton_hoerbar_ms.is_none() && r.runde.abgebrochen_durch.is_none() {
                    r.runde.abgebrochen_durch = Some("folgesatz".into());
                }
                r
            });
            let folgesatz = alt.is_some();
            *g = Some(LaufendeRunde {
                start: Instant::now(),
                pfad,
                runde: LiveRunde {
                    zeit: Local::now().fixed_offset().to_rfc3339(),
                    sprachende_ms: Some(0),
                    folgesatz,
                    ..LiveRunde::default()
                },
            });
            alt
        };
        if let Some(r) = vorher {
            let _ = schreibe_runde(&r.pfad, &r.runde);
        }
    }

    pub fn erkennung_fertig(&self) {
        if let Some(r) = self.sperre().as_mut() {
            let ms = r.seit_ms();
            r.runde.erkennung_fertig_ms.get_or_insert(ms);
        }
    }

    pub fn anfrage_modell(&self, weg: &str, vorige_abgebrochen: bool) {
        if let Some(r) = self.sperre().as_mut() {
            let ms = r.seit_ms();
            r.runde.anfrage_modell_ms.get_or_insert(ms);
            r.runde.weg = Some(weg.into());
            if vorige_abgebrochen {
                r.runde.vorige_abgebrochen = true;
            }
        }
    }

    pub fn kontext_fertig(&self) {
        if let Some(r) = self.sperre().as_mut() {
            let ms = r.seit_ms();
            r.runde.kontext_fertig_ms.get_or_insert(ms);
        }
    }

    pub fn verbrauch(&self, cache_treffer: Option<u64>, thinking_tokens: Option<u64>) {
        if let Some(r) = self.sperre().as_mut() {
            if let Some(c) = cache_treffer {
                r.runde.cache_treffer = Some(r.runde.cache_treffer.unwrap_or(0).saturating_add(c));
            }
            if let Some(t) = thinking_tokens {
                r.runde.thinking_tokens =
                    Some(r.runde.thinking_tokens.unwrap_or(0).saturating_add(t));
            }
        }
    }

    pub fn erstes_token(&self) {
        if let Some(r) = self.sperre().as_mut() {
            let ms = r.seit_ms();
            r.runde.erstes_token_ms.get_or_insert(ms);
        }
    }

    pub fn werkzeug(&self, name: String, dauer_ms: u64) {
        if let Some(r) = self.sperre().as_mut() {
            if r.runde.stimme_start_ms.is_none() && r.runde.ton_hoerbar_ms.is_none() {
                r.runde.werkzeug_vor_satz = true;
            }
            r.runde.werkzeuge.push(WerkzeugZeit { name, dauer_ms });
        }
    }

    pub fn stimme_start(&self, ist_quittung: bool) {
        if let Some(r) = self.sperre().as_mut() {
            let ms = r.seit_ms();
            if ist_quittung {
                r.runde.quittung_ms.get_or_insert(ms);
            } else {
                r.runde.erster_satz_ms.get_or_insert(ms);
                r.runde.stimme_start_ms.get_or_insert(ms);
                r.runde.satzgrenzen += 1;
            }
        }
    }

    pub fn ton_hoerbar(&self, ist_quittung: bool) {
        if ist_quittung {
            return;
        }
        if let Some(r) = self.sperre().as_mut() {
            let ms = r.seit_ms();
            r.runde.ton_hoerbar_ms.get_or_insert(ms);
        }
    }

    pub fn gefiltert_leer(&self) {
        if let Some(r) = self.sperre().as_mut() {
            r.runde.gefiltert_leer = true;
        }
    }

    pub fn abbruch(&self, grund: &str) {
        if let Some(r) = self.sperre().as_mut() {
            r.runde
                .abgebrochen_durch
                .get_or_insert_with(|| grund.into());
        }
    }

    /// Flushes the active round (if any) to the device log with the final underrun count.
    pub fn abschliessen(&self, unterlaeufe: (u64, u64)) {
        let fertig = self.sperre().take().map(|mut r| {
            r.runde.unterlaeufe = unterlaeufe.0;
            r.runde.unterlauf_ms = unterlaeufe.1;
            r
        });
        if let Some(r) = fertig {
            let _ = schreibe_runde(&r.pfad, &r.runde);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::live_log::lese_runden;
    use tempfile::tempdir;

    #[test]
    fn records_full_round_and_marks_followup_when_previous_was_open() {
        let dir = tempdir().unwrap();
        let pfad = dir.path().join("live-latenz.jsonl");
        let m = LiveMessung::default();

        m.sprachende(pfad.clone(), (0, 0));
        m.erkennung_fertig();
        m.anfrage_modell("api", false);
        m.kontext_fertig();
        m.werkzeug("brett_block".into(), 420);
        m.erstes_token();
        m.stimme_start(false);
        m.ton_hoerbar(false);
        m.verbrauch(Some(8_000), Some(120));
        m.verbrauch(Some(2_000), None);
        m.gefiltert_leer();

        // A follow-up round arrives before the first was explicitly closed.
        m.sprachende(pfad.clone(), (1, 25));
        m.erkennung_fertig();
        m.anfrage_modell("abo", true);
        m.abbruch("unterbrechen");
        m.abschliessen((0, 0));

        let runden = lese_runden(&pfad, 10).unwrap();
        assert_eq!(runden.len(), 2);
        assert_eq!(runden[0].sprachende_ms, Some(0));
        assert!(runden[0].erkennung_fertig_ms.is_some());
        assert!(runden[0].anfrage_modell_ms.is_some());
        assert!(runden[0].kontext_fertig_ms.is_some());
        assert!(runden[0].erstes_token_ms.is_some());
        assert!(runden[0].stimme_start_ms.is_some());
        assert!(runden[0].ton_hoerbar_ms.is_some());
        assert_eq!(runden[0].cache_treffer, Some(10_000));
        assert_eq!(runden[0].thinking_tokens, Some(120));
        assert_eq!(runden[0].werkzeuge.len(), 1);
        assert!(runden[0].werkzeug_vor_satz);
        assert_eq!(runden[0].unterlaeufe, 1);
        assert_eq!(runden[0].unterlauf_ms, 25);
        assert!(runden[0].gefiltert_leer);
        assert!(!runden[0].folgesatz);

        assert!(runden[1].folgesatz);
        assert!(runden[1].vorige_abgebrochen);
        assert_eq!(runden[1].abgebrochen_durch.as_deref(), Some("unterbrechen"));
        assert_eq!(runden[1].kontext_fertig_ms, None);
        assert_eq!(runden[1].cache_treffer, None);
        assert_eq!(runden[1].thinking_tokens, None);
    }
}
