//! Speaking faster or slower without changing the pitch (the tempo slider, TP1).
//!
//! The voice arrives as a stream of chunks, so this is a streaming WSOLA: overlapping grains of the
//! input are laid on the output at a fixed hop, but each is taken from the input at a pace of
//! `tempo` and nudged to the place where it best continues the grain before (so waves of a voiced
//! sound line up and nothing warbles). Plain `std`, no model, runs in real time on a speech signal.

/// Grain length in seconds. Long enough for a pitch period of a low voice, short enough to keep
/// consonants whole.
const KORN_S: f64 = 0.03;
/// How far a grain may move to find its place, in seconds (a bit more than one pitch period).
const SUCHE_S: f64 = 0.01;
/// Below this distance from 1 the tempo counts as normal and the samples pass untouched.
const NORMAL: f64 = 0.02;
/// Hard cap on buffered input seconds so oversized bursts cannot accumulate unbounded memory.
pub const MAX_EIN_SEKUNDEN: usize = 10;

pub struct Strecker {
    rate: u32,
    korn: usize,
    hop: usize,
    suche: usize,
    fenster: Vec<f32>,
    /// Input not yet used up; `basis` is the absolute index of its first sample.
    ein: Vec<f32>,
    basis: usize,
    /// Where the next grain would start without the search, absolute, in input samples.
    pos: f64,
    /// Start of the grain laid last (absolute), `None` before the first.
    letzte: Option<usize>,
    /// The overlap still to be completed by the next grain: `korn` samples.
    summe: Vec<f32>,
    /// Whether anything was cut or stretched since the last end: a chunk passes untouched only
    /// while the state is empty, so switching tempo mid-sentence never skips or doubles audio.
    im_gang: bool,
}

fn sauberes_tempo(tempo: f64) -> f64 {
    if tempo.is_finite() {
        tempo.clamp(0.25, 4.0)
    } else {
        1.0
    }
}

impl Strecker {
    pub fn neu(rate: u32) -> Self {
        let korn = ((f64::from(rate) * KORN_S) as usize).max(16) & !1;
        let hop = korn / 2;
        let suche = ((f64::from(rate) * SUCHE_S) as usize).max(1);
        // Periodic Hann: two grains at half a grain apart add up to exactly 1.
        let fenster = (0..korn)
            .map(|i| (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / korn as f64).cos()) as f32)
            .collect();
        Self {
            rate,
            korn,
            hop,
            suche,
            fenster,
            ein: Vec::new(),
            basis: 0,
            pos: 0.0,
            letzte: None,
            summe: vec![0.0; korn],
            im_gang: false,
        }
    }

    /// Takes the next samples of the sentence, gives the samples that are final by now (more
    /// follow with the next call, the rest with [`beende`](Self::beende)). `tempo` 2 is twice as fast.
    pub fn schiebe(&mut self, pcm: &[f32], tempo: f64) -> Vec<f32> {
        let tempo = sauberes_tempo(tempo);
        if !self.im_gang && (tempo - 1.0).abs() < NORMAL {
            return pcm.to_vec();
        }
        self.im_gang = true;
        let max_ein = (MAX_EIN_SEKUNDEN * self.rate as usize).max(2 * self.korn + 2 * self.suche);
        if pcm.len() >= max_ein {
            let weg = self.ein.len() + pcm.len() - max_ein;
            self.ein.clear();
            self.ein.extend_from_slice(&pcm[pcm.len() - max_ein..]);
            self.basis = self.basis.saturating_add(weg);
            if self.pos < self.basis as f64 {
                self.pos = self.basis as f64;
            }
            if self.letzte.is_some_and(|l| l < self.basis) {
                self.letzte = None;
            }
        } else {
            self.ein.extend_from_slice(pcm);
            let ueber = self.ein.len().saturating_sub(max_ein);
            if ueber > 0 {
                self.ein.drain(..ueber);
                self.basis = self.basis.saturating_add(ueber);
                if self.pos < self.basis as f64 {
                    self.pos = self.basis as f64;
                }
                if self.letzte.is_some_and(|l| l < self.basis) {
                    self.letzte = None;
                }
            }
        }
        self.arbeite(tempo)
    }

    /// Discards all buffered input and overlap state immediately without flushing a tail (barge-in / stop).
    pub fn abbrechen(&mut self) {
        self.ein.clear();
        self.basis = 0;
        self.pos = 0.0;
        self.letzte = None;
        self.summe.fill(0.0);
        self.im_gang = false;
    }

    /// The tail of the sentence; the state is empty again after it.
    pub fn beende(&mut self, tempo: f64) -> Vec<f32> {
        if !self.im_gang {
            return Vec::new();
        }
        let tempo = sauberes_tempo(tempo);
        // Silence to run the last real samples out of the grain.
        self.ein
            .extend(std::iter::repeat_n(0.0, 2 * self.korn + 2 * self.suche));
        let mut aus = self.arbeite(tempo);
        // What the padding made is silence; leave the fade of the real end, not 60 ms of nothing.
        let stumm = aus.iter().rev().take_while(|s| s.abs() < 1e-4).count();
        aus.truncate(aus.len() - stumm.min(aus.len()));
        self.abbrechen();
        aus
    }

    fn arbeite(&mut self, tempo: f64) -> Vec<f32> {
        let mut aus = Vec::new();
        loop {
            let ziel = self.pos.round() as usize;
            let (lo, hi) = match self.letzte {
                None => (ziel, ziel),
                Some(_) => (
                    ziel.saturating_sub(self.suche).max(self.basis),
                    ziel + self.suche,
                ),
            };
            let ziel_start = self.letzte.map(|l| l + self.hop);
            let noetig = hi.max(ziel_start.unwrap_or(0)) + self.korn;
            if noetig > self.basis + self.ein.len() {
                break;
            }
            let p = match ziel_start {
                None => lo,
                Some(z) => self.beste_stelle(lo, hi, z),
            };
            for i in 0..self.korn {
                self.summe[i] += self.ein[p - self.basis + i] * self.fenster[i];
            }
            // The first half is final: the next grain starts where it ends.
            aus.extend_from_slice(&self.summe[..self.hop]);
            self.summe.copy_within(self.hop.., 0);
            self.summe[self.hop..].fill(0.0);
            self.letzte = Some(p);
            self.pos += tempo * self.hop as f64;
        }
        // Everything before the earliest place still looked at goes.
        let frei = self.pos.round() as usize;
        let frei = frei
            .saturating_sub(self.suche)
            .min(self.letzte.map_or(frei, |l| l + self.hop));
        if frei > self.basis {
            self.ein.drain(..(frei - self.basis).min(self.ein.len()));
            self.basis = frei;
        }
        aus
    }

    /// The start in `lo..=hi` where the input best matches `ziel`, the natural continuation of the
    /// grain before (normalised correlation over the overlap, every second sample).
    fn beste_stelle(&self, lo: usize, hi: usize, ziel: usize) -> usize {
        let ref_ = &self.ein[ziel - self.basis..ziel - self.basis + self.hop];
        let mut beste = (f64::MIN, lo);
        for p in lo..=hi {
            let kand = &self.ein[p - self.basis..p - self.basis + self.hop];
            let (mut punkt, mut energie) = (0.0f64, 1e-9f64);
            for i in (0..self.hop).step_by(2) {
                punkt += f64::from(kand[i]) * f64::from(ref_[i]);
                energie += f64::from(kand[i]) * f64::from(kand[i]);
            }
            let wert = punkt / energie.sqrt();
            if wert > beste.0 {
                beste = (wert, p);
            }
        }
        beste.1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;

    fn ton(hz: f64, sekunden: f64) -> Vec<f32> {
        (0..(f64::from(RATE) * sekunden) as usize)
            .map(|i| (std::f64::consts::TAU * hz * i as f64 / f64::from(RATE)).sin() as f32 * 0.5)
            .collect()
    }

    fn stueckweise(pcm: &[f32], tempo: f64) -> Vec<f32> {
        let mut s = Strecker::neu(RATE);
        let mut aus = Vec::new();
        for chunk in pcm.chunks(1_700) {
            aus.extend(s.schiebe(chunk, tempo));
        }
        aus.extend(s.beende(tempo));
        aus
    }

    fn nulldurchgaenge(pcm: &[f32]) -> usize {
        pcm.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count()
    }

    #[test]
    fn normal_tempo_passes_the_samples_untouched() {
        let pcm = ton(220.0, 0.5);
        assert_eq!(stueckweise(&pcm, 1.0), pcm);
    }

    #[test]
    fn twice_the_tempo_halves_the_length_and_keeps_the_pitch() {
        let pcm = ton(220.0, 2.0);
        let aus = stueckweise(&pcm, 2.0);
        let verhaeltnis = aus.len() as f64 / pcm.len() as f64;
        assert!((verhaeltnis - 0.5).abs() < 0.06, "{verhaeltnis}");
        // Same number of waves per second: 220 Hz still.
        let hz = nulldurchgaenge(&aus[4_000..aus.len() - 4_000]) as f64
            / ((aus.len() - 8_000) as f64 / f64::from(RATE));
        assert!((hz - 220.0).abs() < 8.0, "{hz}");
    }

    #[test]
    fn half_the_tempo_doubles_the_length_and_keeps_the_pitch() {
        let pcm = ton(220.0, 1.0);
        let aus = stueckweise(&pcm, 0.5);
        let verhaeltnis = aus.len() as f64 / pcm.len() as f64;
        assert!((verhaeltnis - 2.0).abs() < 0.12, "{verhaeltnis}");
        let hz = nulldurchgaenge(&aus[4_000..aus.len() - 4_000]) as f64
            / ((aus.len() - 8_000) as f64 / f64::from(RATE));
        assert!((hz - 220.0).abs() < 8.0, "{hz}");
    }

    #[test]
    fn the_loudness_stays_the_same() {
        let pcm = ton(180.0, 1.0);
        let aus = stueckweise(&pcm, 1.5);
        let spitze = aus[3_000..aus.len() - 3_000]
            .iter()
            .fold(0.0f32, |m, s| m.max(s.abs()));
        assert!((spitze - 0.5).abs() < 0.08, "{spitze}");
    }

    #[test]
    fn a_new_sentence_starts_from_nothing() {
        let mut s = Strecker::neu(RATE);
        s.schiebe(&ton(220.0, 0.3), 1.5);
        s.beende(1.5);
        let pcm = ton(220.0, 0.2);
        assert_eq!(s.schiebe(&pcm, 1.0), pcm);
    }

    #[test]
    fn non_finite_tempo_falls_back_to_normal_without_hanging() {
        let pcm = ton(220.0, 0.3);
        for tempo in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let mut s = Strecker::neu(RATE);
            let _ = s.schiebe(&pcm[..4_000], 1.5);
            let aus = s.schiebe(&pcm[4_000..], tempo);
            let rest = s.beende(tempo);
            assert!(aus.len() + rest.len() > 0, "{tempo}");
        }
    }

    #[test]
    fn abbrechen_discards_buffered_audio_immediately_on_barge_in() {
        let mut s = Strecker::neu(RATE);
        let _ = s.schiebe(&ton(220.0, 0.3), 1.5);
        s.abbrechen();
        // No tail audio leaks out after barge-in, and normal tempo passes through again.
        assert!(s.beende(1.5).is_empty());
        let pcm = ton(220.0, 0.1);
        assert_eq!(s.schiebe(&pcm, 1.0), pcm);
    }

    #[test]
    fn oversized_burst_is_capped_without_unbounded_growth() {
        let mut s = Strecker::neu(RATE);
        let riesig = ton(220.0, (MAX_EIN_SEKUNDEN + 4) as f64);
        let aus = s.schiebe(&riesig, 1.5);
        assert!(!aus.is_empty());
        assert!(s.ein.len() <= MAX_EIN_SEKUNDEN * RATE as usize);
        let rest = s.beende(1.5);
        assert!(!rest.is_empty());
    }
}
