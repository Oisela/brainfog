//! From what a microphone delivers to what Whisper wants: mono at 16 kHz, in pieces of at most
//! 30 seconds. All of it is plain arithmetic on samples, so it runs in tests without any device.

use std::ops::Range;

/// The sample rate of the model.
pub const RATE: u32 = 16_000;
/// The model hears 30 seconds at a time.
pub const MAX_ABSCHNITT: usize = 30 * RATE as usize;
/// A cut is looked for in the last seconds of a piece: a word cut in two is lost.
const SUCHBEREICH: usize = 5 * RATE as usize;
/// Long enough to tell a pause from the gap inside a word.
const FENSTER: usize = RATE as usize / 10;
/// About -60 dBFS: below that nobody spoke, the microphone is muted or nothing arrives.
const STILLE: f32 = 0.001;

/// Averages the channels. A frame cut off at the end is dropped.
pub fn mono(samples: &[f32], kanaele: usize) -> Vec<f32> {
    if kanaele <= 1 {
        return samples.to_vec();
    }
    samples
        .chunks_exact(kanaele)
        .map(|f| f.iter().sum::<f32>() / kanaele as f32)
        .collect()
}

/// Mono at [`RATE`]. A moving average keeps frequencies above the new Nyquist limit from folding
/// back into the speech range, linear interpolation does the rest; speech recognition does not
/// need more than that.
pub fn auf_16k(pcm: &[f32], rate: u32) -> Vec<f32> {
    if rate == RATE || pcm.is_empty() || rate == 0 {
        return pcm.to_vec();
    }
    let breite = (rate as usize + RATE as usize / 2) / RATE as usize;
    let geglaettet = if breite > 1 {
        gleitender_mittelwert(pcm, breite)
    } else {
        pcm.to_vec()
    };
    let schritt = f64::from(rate) / f64::from(RATE);
    let laenge = (pcm.len() as f64 / schritt) as usize;
    (0..laenge)
        .map(|i| {
            let ort = i as f64 * schritt;
            let a = ort as usize;
            let rest = (ort - a as f64) as f32;
            let links = geglaettet[a.min(geglaettet.len() - 1)];
            let rechts = geglaettet[(a + 1).min(geglaettet.len() - 1)];
            links + (rechts - links) * rest
        })
        .collect()
}

fn gleitender_mittelwert(pcm: &[f32], breite: usize) -> Vec<f32> {
    let halb = breite / 2;
    (0..pcm.len())
        .map(|i| {
            let von = i.saturating_sub(halb);
            let bis = (i + breite - halb).min(pcm.len());
            pcm[von..bis].iter().sum::<f32>() / (bis - von) as f32
        })
        .collect()
}

fn energie(pcm: &[f32]) -> f32 {
    if pcm.is_empty() {
        return 0.0;
    }
    (pcm.iter().map(|s| s * s).sum::<f32>() / pcm.len() as f32).sqrt()
}

/// Whether nothing worth hearing is in `pcm`: no window rises above [`STILLE`].
pub fn still(pcm: &[f32]) -> bool {
    pcm.chunks(FENSTER).all(|f| energie(f) < STILLE)
}

/// Where the quietest window of `pcm` starts.
fn leiseste_stelle(pcm: &[f32]) -> usize {
    let mut beste = (f32::INFINITY, 0);
    for (i, fenster) in pcm.as_chunks::<FENSTER>().0.iter().enumerate() {
        let e = energie(fenster);
        if e < beste.0 {
            beste = (e, i * FENSTER + FENSTER / 2);
        }
    }
    beste.1
}

/// Splits a recording into pieces of at most [`MAX_ABSCHNITT`] samples, cutting at the quietest
/// spot near each end. Together the pieces cover every sample once.
pub fn abschnitte(pcm: &[f32]) -> Vec<Range<usize>> {
    let mut stuecke = Vec::new();
    let mut von = 0;
    while pcm.len() - von > MAX_ABSCHNITT {
        let ende = von + MAX_ABSCHNITT;
        let suche = ende - SUCHBEREICH;
        let bis = suche + leiseste_stelle(&pcm[suche..ende]);
        stuecke.push(von..bis);
        von = bis;
    }
    if von < pcm.len() {
        stuecke.push(von..pcm.len());
    }
    stuecke
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    fn sinus(frequenz: f32, rate: u32, n: usize) -> Vec<f32> {
        (0..n)
            .map(|i| (TAU * frequenz * i as f32 / rate as f32).sin())
            .collect()
    }

    fn nulldurchgaenge(pcm: &[f32]) -> usize {
        pcm.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count()
    }

    #[test]
    fn stereo_becomes_the_mean_of_its_channels() {
        assert_eq!(mono(&[1.0, 0.0, 0.5, 0.5, 9.0], 2), vec![0.5, 0.5]);
        assert_eq!(mono(&[0.25, 0.75], 1), vec![0.25, 0.75]);
    }

    #[test]
    fn speech_frequencies_survive_the_new_rate() {
        for rate in [44_100, 48_000, 96_000, 8_000] {
            let pcm = sinus(440.0, rate, rate as usize);
            let neu = auf_16k(&pcm, rate);
            assert!((neu.len() as i64 - RATE as i64).abs() <= 1, "{rate}");
            assert!((nulldurchgaenge(&neu) as i64 - 440).abs() <= 1, "{rate}");
            let pegel = neu.iter().fold(0.0f32, |m, s| m.max(s.abs()));
            assert!(pegel > 0.9, "{rate}: {pegel}");
        }
    }

    #[test]
    fn what_is_too_high_for_the_new_rate_is_damped() {
        let neu = auf_16k(&sinus(20_000.0, 48_000, 48_000), 48_000);
        assert!(energie(&neu) < 0.3, "{}", energie(&neu));
    }

    #[test]
    fn the_right_rate_stays_untouched() {
        assert_eq!(auf_16k(&[0.1, 0.2], RATE), vec![0.1, 0.2]);
        assert!(auf_16k(&[], 48_000).is_empty());
    }

    #[test]
    fn silence_and_speech_are_told_apart() {
        assert!(still(&[]));
        assert!(still(&vec![0.0; 16_000]));
        assert!(still(&vec![0.0005; 16_000]));
        let mut mit_wort = vec![0.0; 16_000];
        mit_wort[8_000..9_000].fill(0.05);
        assert!(!still(&mit_wort));
    }

    #[test]
    fn a_short_recording_stays_whole() {
        assert_eq!(abschnitte(&vec![0.1; 1_000]), vec![0..1_000]);
        assert!(abschnitte(&[]).is_empty());
        assert_eq!(
            abschnitte(&vec![0.1; MAX_ABSCHNITT]),
            vec![0..MAX_ABSCHNITT]
        );
    }

    #[test]
    fn a_cut_falls_into_the_pause_and_nothing_is_lost() {
        let mut pcm = vec![0.2; 70 * RATE as usize];
        // A pause at 27 seconds, inside the range the cut is looked for.
        let pause = 27 * RATE as usize;
        pcm[pause..pause + RATE as usize / 2].fill(0.0);
        let stuecke = abschnitte(&pcm);
        assert!(stuecke[0].end >= pause && stuecke[0].end <= pause + RATE as usize / 2);
        assert_eq!(stuecke.first().unwrap().start, 0);
        assert_eq!(stuecke.last().unwrap().end, pcm.len());
        for paar in stuecke.windows(2) {
            assert_eq!(paar[0].end, paar[1].start);
        }
        assert!(stuecke.iter().all(|s| s.len() <= MAX_ABSCHNITT));
    }
}
