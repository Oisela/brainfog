//! Two-stage turn-end detection (Stage 1: pluggable VAD, Stage 2: Smart-Turn heuristic).
//!
//! Distinguishes a mid-sentence thinking pause (open conjunctions/fillers, sustained energy,
//! short speech) from a genuine sentence end (terminal punctuation, falling energy contour,
//! sufficient speech duration) while always keeping a hard silence fallback.

use crate::live::{Erkennung, Geduld, Regeln, RAHMEN, WORT_FAKTOR};

/// Default speech probability threshold for Stage 1 VAD detectors.
pub const STANDARD_VAD_SCHWELLE: f32 = 0.5;

/// Default frame-RMS threshold for [`EnergieVad`].
pub const STANDARD_ENERGIE_SCHWELLE: f32 = 0.015;

/// Minimum speech duration before non-punctuated fast sentence-end triggers.
pub const MIN_REDE_FUER_SCHNELL_MS: u64 = 600;

/// Default ratio `ausklang_rms / spitzen_rms` below which prosodic energy drop is recognized.
pub const ENERGIE_ABFALL_FAKTOR: f32 = 0.55;

/// Default German open conjunctions and hesitation fillers signaling a thinking pause.
pub const OFFENE_WOERTER: &[&str] = &[
    "weil", "aber", "und", "also", "ähm", "äh", "oder", "dass", "ob", "wenn", "denn", "sondern",
    "hm", "hmm", "naja", "quasi",
];

const AUSKLANG_FENSTER_MS: f32 = 160.0;

/// Stage 1 (VAD): pluggable voice activity detector returning speech probability in `0.0..=1.0`
/// for one frame of [`RAHMEN`] mono samples at [`crate::audio::RATE`].
///
/// Ships with [`EarshotVad`] and [`EnergieVad`]; an ONNX adapter (e.g. Silero VAD via `ort`) can
/// implement this trait directly once a model file is registered in [`crate::modell`].
pub trait VadDetektor: Send {
    fn wahrscheinlichkeit(&mut self, rahmen: &[f32]) -> f32;

    fn spricht(&mut self, rahmen: &[f32]) -> bool {
        self.wahrscheinlichkeit(rahmen) >= STANDARD_VAD_SCHWELLE
    }
}

impl<F: FnMut(&[f32]) -> bool + Send> VadDetektor for F {
    fn wahrscheinlichkeit(&mut self, rahmen: &[f32]) -> f32 {
        if (self)(rahmen) {
            1.0
        } else {
            0.0
        }
    }
}

impl VadDetektor for Box<dyn VadDetektor> {
    fn wahrscheinlichkeit(&mut self, rahmen: &[f32]) -> f32 {
        self.as_mut().wahrscheinlichkeit(rahmen)
    }

    fn spricht(&mut self, rahmen: &[f32]) -> bool {
        self.as_mut().spricht(rahmen)
    }
}

/// Adapts any [`VadDetektor`] to the legacy [`Erkennung`] callback signature.
pub fn als_erkennung(mut vad: impl VadDetektor + 'static) -> Erkennung {
    Box::new(move |rahmen: &[f32]| vad.spricht(rahmen))
}

/// Stage 1 VAD backed by `earshot` (pure Rust, local, no model file).
pub struct EarshotVad {
    detektor: earshot::Detector,
    rahmen: [f32; RAHMEN],
    schwelle: f32,
}

impl EarshotVad {
    pub fn neu() -> Self {
        Self::mit_schwelle(STANDARD_VAD_SCHWELLE)
    }

    pub fn mit_schwelle(schwelle: f32) -> Self {
        Self {
            detektor: earshot::Detector::default(),
            rahmen: [0.0; RAHMEN],
            schwelle: schwelle.clamp(0.0, 1.0),
        }
    }
}

impl Default for EarshotVad {
    fn default() -> Self {
        Self::neu()
    }
}

impl VadDetektor for EarshotVad {
    fn wahrscheinlichkeit(&mut self, rahmen: &[f32]) -> f32 {
        self.rahmen.fill(0.0);
        for (z, s) in self.rahmen.iter_mut().zip(rahmen) {
            *z = s.clamp(-1.0, 1.0);
        }
        self.detektor.predict_f32(&self.rahmen).clamp(0.0, 1.0)
    }

    fn spricht(&mut self, rahmen: &[f32]) -> bool {
        self.wahrscheinlichkeit(rahmen) >= self.schwelle
    }
}

/// Deterministic Stage 1 VAD based on frame RMS energy.
#[derive(Debug, Clone, Copy)]
pub struct EnergieVad {
    schwelle: f32,
}

impl EnergieVad {
    pub fn neu(schwelle: f32) -> Self {
        Self {
            schwelle: schwelle.max(1e-6),
        }
    }
}

impl Default for EnergieVad {
    fn default() -> Self {
        Self::neu(STANDARD_ENERGIE_SCHWELLE)
    }
}

impl VadDetektor for EnergieVad {
    fn wahrscheinlichkeit(&mut self, rahmen: &[f32]) -> f32 {
        let rms = rahmen_rms(rahmen);
        (rms / (2.0 * self.schwelle)).clamp(0.0, 1.0)
    }

    fn spricht(&mut self, rahmen: &[f32]) -> bool {
        rahmen_rms(rahmen) >= self.schwelle
    }
}

/// Frame RMS level in `0.0..=1.0+`.
pub(crate) fn rahmen_rms(pcm: &[f32]) -> f32 {
    if pcm.is_empty() {
        return 0.0;
    }
    (pcm.iter().map(|s| s * s).sum::<f32>() / pcm.len() as f32).sqrt()
}

/// Linguistic completion signal extracted from an optional partial transcript.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextSignal {
    /// No partial transcript available yet.
    KeinText,
    /// Open filler/conjunction or trailing open punctuation (thinking pause).
    Offen,
    /// Words present, neither clearly open nor clearly terminated.
    Neutral,
    /// Completed statement or question.
    Abgeschlossen,
}

/// Classifies a partial transcript into open thinking pause, neutral, or completed sentence.
pub fn analysiere_text(text: &str, offene_woerter: &[String]) -> TextSignal {
    let text = text.trim();
    if text.is_empty() || !text.chars().any(char::is_alphanumeric) {
        return TextSignal::KeinText;
    }
    if text.ends_with("...")
        || matches!(
            text.chars().last(),
            Some(',' | ';' | ':' | '…' | '—' | '–' | '-')
        )
    {
        return TextSignal::Offen;
    }

    let letztes = text.split_whitespace().next_back().map(|w| {
        w.trim_matches(|c: char| !c.is_alphanumeric())
            .to_lowercase()
    });
    if let Some(ref wort) = letztes {
        if !wort.is_empty() && offene_woerter.iter().any(|o| o.to_lowercase() == *wort) {
            return TextSignal::Offen;
        }
    }

    let kern = text.trim_end_matches(['"', '\'', '”', '“', '»', '«', ')', ']']);
    let wort_anzahl = text
        .split_whitespace()
        .filter(|w| w.chars().any(char::is_alphanumeric))
        .count();
    let abgeschlossen = if kern.ends_with('?') || kern.ends_with('!') {
        wort_anzahl >= 1
    } else if kern.ends_with('.') && !kern.ends_with("..") {
        wort_anzahl >= 2
    } else {
        false
    };

    if abgeschlossen {
        TextSignal::Abgeschlossen
    } else {
        TextSignal::Neutral
    }
}

/// Configuration for Stage 2 Smart-Turn endpoint detection.
#[derive(Debug, Clone, PartialEq)]
pub struct EndpunktKonfig {
    /// When `false`, disables Smart Turn and falls back to fixed `standard_ms` silence.
    pub aktiv: bool,
    /// Silence threshold (ms) for a clear sentence end.
    pub schnell_ms: u64,
    /// Fixed silence threshold (ms) used as neutral fallback.
    pub standard_ms: u64,
    /// Extended silence window (ms) during a detected thinking pause.
    pub denkpause_ms: u64,
    /// Hard upper bound (ms) that always ends a turn (never hangs).
    pub max_stille_ms: u64,
    /// Minimum cumulative speech duration (ms) before prosodic fast-end triggers.
    pub min_rede_fuer_schnell_ms: u64,
    /// Ratio `ausklang_rms / spitzen_rms` below which prosodic energy drop is recognized.
    pub energie_abfall_faktor: f32,
    /// Open conjunctions/fillers that signal a thinking pause.
    pub offene_woerter: Vec<String>,
}

impl EndpunktKonfig {
    /// Derives Smart-Turn timings from [`Regeln`], preserving fixed silence as fallback.
    pub fn aus_regeln(regeln: &Regeln) -> Self {
        let standard_ms = regeln.geduld.pause_ms();
        let (schnell_ms, denkpause_ms) = match regeln.geduld {
            Geduld::Ungeduldig => (320, 1800),
            Geduld::Normal => (400, 2400),
            Geduld::Geduldig => (450, 3200),
        };
        let max_stille_ms = (standard_ms * WORT_FAKTOR).max(denkpause_ms);
        let mut offene_woerter: Vec<String> =
            OFFENE_WOERTER.iter().map(|w| (*w).to_string()).collect();
        for w in &regeln.woerter {
            let norm = w.trim().to_lowercase();
            if !norm.is_empty() && !offene_woerter.iter().any(|x| x == &norm) {
                offene_woerter.push(norm);
            }
        }
        Self {
            aktiv: regeln.smart_turn,
            schnell_ms,
            standard_ms,
            denkpause_ms,
            max_stille_ms,
            min_rede_fuer_schnell_ms: MIN_REDE_FUER_SCHNELL_MS,
            energie_abfall_faktor: ENERGIE_ABFALL_FAKTOR,
            offene_woerter,
        }
    }
}

impl Default for EndpunktKonfig {
    fn default() -> Self {
        Self::aus_regeln(&Regeln::default())
    }
}

/// Why Stage 2 ended a turn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SatzendeGrund {
    /// Completed sentence/question in partial transcript.
    Satzabschluss,
    /// Prosodic energy drop after sufficient speech duration.
    Prosodie,
    /// Neutral fixed silence threshold.
    StandardStille,
    /// Hard maximum silence fallback (even after a thinking pause).
    HarterFallback,
}

/// Decision of Stage 2 after a frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TurnEntscheidung {
    /// No speech has occurred in this turn yet.
    Still,
    /// Speaker is currently active.
    Spricht,
    /// Short pause, waiting to see if the speaker continues.
    Warten,
    /// Thinking pause detected; waiting with extended patience up to `warte_bis_ms`.
    Denkpause { warte_bis_ms: u64 },
    /// Turn ended.
    Satzende { grund: SatzendeGrund },
}

/// Stage 2 Smart-Turn state machine for one utterance.
#[derive(Debug, Clone)]
pub struct SmartTurn {
    konfig: EndpunktKonfig,
    hat_gesprochen: bool,
    gesamt_rede_ms: u64,
    still_ms: u64,
    spitzen_rms: f32,
    ausklang_rms: f32,
}

impl SmartTurn {
    pub fn neu(konfig: EndpunktKonfig) -> Self {
        Self {
            konfig,
            hat_gesprochen: false,
            gesamt_rede_ms: 0,
            still_ms: 0,
            spitzen_rms: 0.0,
            ausklang_rms: 0.0,
        }
    }

    pub fn konfig(&self) -> &EndpunktKonfig {
        &self.konfig
    }

    pub fn zuruecksetzen(&mut self) {
        self.hat_gesprochen = false;
        self.gesamt_rede_ms = 0;
        self.still_ms = 0;
        self.spitzen_rms = 0.0;
        self.ausklang_rms = 0.0;
    }

    /// Whether the speech energy has clearly dropped compared to the turn's peak smoothed level.
    pub fn energie_abfall(&self) -> bool {
        self.spitzen_rms > 1e-4
            && self.ausklang_rms <= self.spitzen_rms * self.konfig.energie_abfall_faktor
    }

    /// Updates prosody and timing with one frame and returns the Stage 2 turn decision.
    pub fn bewerte(
        &mut self,
        spricht: bool,
        rms: f32,
        ms: u64,
        teiltext: Option<&str>,
    ) -> TurnEntscheidung {
        if spricht {
            self.hat_gesprochen = true;
            self.gesamt_rede_ms += ms;
            self.still_ms = 0;
            if rms > 0.0 {
                let alpha = (ms as f32 / AUSKLANG_FENSTER_MS).clamp(0.0, 1.0);
                if self.ausklang_rms == 0.0 {
                    self.ausklang_rms = rms;
                } else {
                    self.ausklang_rms += (rms - self.ausklang_rms) * alpha;
                }
                if self.ausklang_rms > self.spitzen_rms {
                    self.spitzen_rms = self.ausklang_rms;
                }
            }
            return TurnEntscheidung::Spricht;
        }

        if !self.hat_gesprochen {
            return TurnEntscheidung::Still;
        }

        self.still_ms += ms;
        self.entscheide_pause(teiltext)
    }

    /// Computes the current silence threshold and decision without advancing time.
    pub fn entscheide_pause(&self, teiltext: Option<&str>) -> TurnEntscheidung {
        if !self.hat_gesprochen {
            return TurnEntscheidung::Still;
        }
        if self.still_ms >= self.konfig.max_stille_ms {
            return TurnEntscheidung::Satzende {
                grund: SatzendeGrund::HarterFallback,
            };
        }
        if !self.konfig.aktiv {
            return if self.still_ms >= self.konfig.standard_ms {
                TurnEntscheidung::Satzende {
                    grund: SatzendeGrund::StandardStille,
                }
            } else {
                TurnEntscheidung::Warten
            };
        }

        let signal = teiltext.map_or(TextSignal::KeinText, |t| {
            analysiere_text(t, &self.konfig.offene_woerter)
        });
        let abfall = self.energie_abfall();
        let genug_rede = self.gesamt_rede_ms >= self.konfig.min_rede_fuer_schnell_ms;

        match signal {
            TextSignal::Offen => {
                let ziel = self.konfig.denkpause_ms.min(self.konfig.max_stille_ms);
                if self.still_ms >= ziel {
                    TurnEntscheidung::Satzende {
                        grund: SatzendeGrund::HarterFallback,
                    }
                } else {
                    TurnEntscheidung::Denkpause { warte_bis_ms: ziel }
                }
            }
            TextSignal::Abgeschlossen => {
                if self.still_ms >= self.konfig.schnell_ms {
                    TurnEntscheidung::Satzende {
                        grund: SatzendeGrund::Satzabschluss,
                    }
                } else {
                    TurnEntscheidung::Warten
                }
            }
            TextSignal::Neutral | TextSignal::KeinText => {
                if abfall && genug_rede {
                    let ziel = (self.konfig.schnell_ms + self.konfig.standard_ms) / 2;
                    if self.still_ms >= ziel {
                        return TurnEntscheidung::Satzende {
                            grund: SatzendeGrund::Prosodie,
                        };
                    }
                    return TurnEntscheidung::Warten;
                }
                if self.still_ms >= self.konfig.standard_ms {
                    TurnEntscheidung::Satzende {
                        grund: SatzendeGrund::StandardStille,
                    }
                } else {
                    TurnEntscheidung::Warten
                }
            }
        }
    }
}

/// Complete two-stage endpoint detector: Stage 1 [`VadDetektor`] + Stage 2 [`SmartTurn`].
pub struct ZweistufenDetektor<V: VadDetektor> {
    vad: V,
    smart_turn: SmartTurn,
    teiltext: String,
}

impl<V: VadDetektor> ZweistufenDetektor<V> {
    pub fn neu(vad: V, konfig: EndpunktKonfig) -> Self {
        Self {
            vad,
            smart_turn: SmartTurn::neu(konfig),
            teiltext: String::new(),
        }
    }

    pub fn setze_teiltext(&mut self, text: &str) {
        self.teiltext.clear();
        self.teiltext.push_str(text.trim());
    }

    pub fn zuruecksetzen(&mut self) {
        self.smart_turn.zuruecksetzen();
        self.teiltext.clear();
    }

    /// Processes one frame of [`RAHMEN`] samples and returns the Stage 2 decision.
    pub fn schritt(&mut self, rahmen: &[f32; RAHMEN]) -> TurnEntscheidung {
        const RAHMEN_MS: u64 = (RAHMEN as u64 * 1000) / crate::audio::RATE as u64;
        let spricht = self.vad.spricht(rahmen);
        let rms = rahmen_rms(rahmen);
        let text = (!self.teiltext.is_empty()).then_some(self.teiltext.as_str());
        self.smart_turn.bewerte(spricht, rms, RAHMEN_MS, text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ton_rahmen(amplitude: f32) -> [f32; RAHMEN] {
        let mut r = [0.0f32; RAHMEN];
        for (i, s) in r.iter_mut().enumerate() {
            *s = amplitude * (i as f32 * 0.3).sin();
        }
        r
    }

    fn still_rahmen() -> [f32; RAHMEN] {
        [0.0f32; RAHMEN]
    }

    fn warte_bis_satzende<V: VadDetektor>(
        det: &mut ZweistufenDetektor<V>,
        max_ms: u64,
    ) -> Option<(u64, SatzendeGrund)> {
        let still = still_rahmen();
        let mut vergangen = 0u64;
        while vergangen < max_ms {
            vergangen += 16;
            if let TurnEntscheidung::Satzende { grund } = det.schritt(&still) {
                return Some((vergangen, grund));
            }
        }
        None
    }

    #[test]
    fn silence_without_prior_speech_never_triggers_a_turn() {
        let mut det = ZweistufenDetektor::neu(EnergieVad::default(), EndpunktKonfig::default());
        let still = still_rahmen();
        for _ in 0..500 {
            assert_eq!(det.schritt(&still), TurnEntscheidung::Still);
        }
    }

    #[test]
    fn thinking_pause_mid_sentence_does_not_trigger_premature_turn_end() {
        for beispiel in [
            "Das Feld verschwindet, weil",
            "Ich glaube ähm",
            "Also wir nehmen erst die Kraft und",
            "Das ist richtig, aber",
            "Moment, also...",
            "Wenn wir das integrieren,",
        ] {
            let konfig = EndpunktKonfig::default();
            let mut det = ZweistufenDetektor::neu(EnergieVad::default(), konfig.clone());
            let sprache = ton_rahmen(0.3);
            for _ in 0..60 {
                assert_eq!(det.schritt(&sprache), TurnEntscheidung::Spricht);
            }
            det.setze_teiltext(beispiel);
            // Wait well past the normal fixed silence threshold (1000 ms): must stay in Denkpause.
            let still = still_rahmen();
            for _ in 0..(1400 / 16) {
                assert!(
                    matches!(det.schritt(&still), TurnEntscheidung::Denkpause { .. }),
                    "premature end for {beispiel:?}"
                );
            }
        }
    }

    #[test]
    fn clear_sentence_end_triggers_much_faster_than_fixed_silence() {
        for beispiel in [
            "Was ist ein elektrisches Feld?",
            "Die Energie bleibt erhalten.",
            "Fertig!",
        ] {
            let konfig = EndpunktKonfig::aus_regeln(&Regeln {
                geduld: Geduld::Geduldig,
                ..Regeln::default()
            });
            let mut det = ZweistufenDetektor::neu(EnergieVad::default(), konfig.clone());
            let sprache = ton_rahmen(0.3);
            for _ in 0..60 {
                det.schritt(&sprache);
            }
            det.setze_teiltext(beispiel);
            let (ms, grund) = warte_bis_satzende(&mut det, konfig.standard_ms)
                .expect("must trigger before standard silence");
            assert_eq!(grund, SatzendeGrund::Satzabschluss, "{beispiel}");
            // Saves > 1.0 s compared to Geduldig's 1600 ms fixed threshold.
            assert!(
                ms <= konfig.schnell_ms + 16,
                "{beispiel}: took {ms} ms, expected <= {} ms",
                konfig.schnell_ms + 16
            );
            assert!(
                konfig.standard_ms - ms >= 1000,
                "{beispiel}: saved only {} ms",
                konfig.standard_ms - ms
            );
        }
    }

    #[test]
    fn long_silence_always_triggers_hard_fallback() {
        let konfig = EndpunktKonfig::default();
        let mut det = ZweistufenDetektor::neu(EnergieVad::default(), konfig.clone());
        let sprache = ton_rahmen(0.3);
        for _ in 0..50 {
            det.schritt(&sprache);
        }
        // Even on an open thinking word, long silence must eventually end the turn.
        det.setze_teiltext("Ich überlege noch, weil");
        let (ms, grund) = warte_bis_satzende(&mut det, konfig.max_stille_ms + 200)
            .expect("hard fallback must trigger");
        assert_eq!(grund, SatzendeGrund::HarterFallback);
        assert!(ms >= konfig.denkpause_ms);
        assert!(ms <= konfig.max_stille_ms + 16);
    }

    #[test]
    fn prosody_energy_drop_speeds_up_sentence_end_without_transcript() {
        let konfig = EndpunktKonfig::default();
        let mut det = ZweistufenDetektor::neu(EnergieVad::neu(0.01), konfig.clone());
        // 640 ms strong speech, then 320 ms falling cadence (amplitude drops from 0.3 to 0.04).
        let laut = ton_rahmen(0.3);
        let leise = ton_rahmen(0.04);
        for _ in 0..40 {
            det.schritt(&laut);
        }
        for _ in 0..20 {
            det.schritt(&leise);
        }
        let (ms, grund) = warte_bis_satzende(&mut det, konfig.standard_ms)
            .expect("prosody drop should trigger before fixed silence");
        assert_eq!(grund, SatzendeGrund::Prosodie);
        assert!(ms < konfig.standard_ms, "took {ms} ms");
    }

    #[test]
    fn disabled_smart_turn_falls_back_to_fixed_silence_threshold() {
        let konfig = EndpunktKonfig::aus_regeln(&Regeln {
            smart_turn: false,
            geduld: Geduld::Normal,
            ..Regeln::default()
        });
        let mut det = ZweistufenDetektor::neu(EnergieVad::default(), konfig.clone());
        let sprache = ton_rahmen(0.3);
        for _ in 0..50 {
            det.schritt(&sprache);
        }
        det.setze_teiltext("Das ist ein fertiger Satz.");
        let (ms, grund) = warte_bis_satzende(&mut det, 1500).expect("must trigger");
        assert_eq!(grund, SatzendeGrund::StandardStille);
        assert!(ms >= konfig.standard_ms);
        assert!(ms <= konfig.standard_ms + 16);
    }

    #[test]
    fn earshot_vad_trait_reports_low_probability_on_silence() {
        let mut vad = EarshotVad::neu();
        let still = still_rahmen();
        for _ in 0..20 {
            assert!(!vad.spricht(&still));
            assert!(vad.wahrscheinlichkeit(&still) < STANDARD_VAD_SCHWELLE);
        }
    }

    #[test]
    fn punctuation_only_partial_transcript_is_treated_as_no_text() {
        let konfig = EndpunktKonfig::default();
        for leer in ["", "   ", "…", "...", ",", "-"] {
            assert_eq!(
                analysiere_text(leer, &konfig.offene_woerter),
                TextSignal::KeinText,
                "{leer:?}"
            );
        }
    }
}
