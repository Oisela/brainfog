//! Which audio device the learner picked, and what a level meter shows. Plain logic on names and
//! samples, so it runs in tests without a device; the app (`cpal`) only supplies the names.

/// The device to open: `index` into the list of names, `ausgewichen` when the learner asked for
/// one that is not there any more (unplugged) and the system default is used instead.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Treffer {
    pub index: Option<usize>,
    pub ausgewichen: bool,
}

/// Finds the wished device by name. `None` or an empty name means "system default" and is no
/// fallback. A name that is gone falls back to the default (`index: None`), reported once.
pub fn waehle(namen: &[String], gewuenscht: Option<&str>) -> Treffer {
    let Some(name) = gewuenscht.filter(|n| !n.is_empty()) else {
        return Treffer {
            index: None,
            ausgewichen: false,
        };
    };
    let index = namen.iter().position(|n| n == name);
    Treffer {
        index,
        ausgewichen: index.is_none(),
    }
}

/// Level of a piece of audio for the meter, 0 to 1: the peak, lifted a little so that quiet speech
/// still moves the bar (a linear peak of 0.05 is normal talking).
pub fn pegel(proben: &[f32]) -> f32 {
    let spitze = proben.iter().fold(0.0f32, |m, p| m.max(p.abs()));
    spitze.sqrt().min(1.0)
}

/// A short sine for the "Testton", mono at `rate`, with a soft start and end so it does not click.
pub fn testton(rate: u32) -> Vec<f32> {
    let n = (rate as usize * 4) / 10;
    let rampe = (rate as usize / 100).max(1);
    (0..n)
        .map(|i| {
            let weich = (i.min(n - 1 - i) as f32 / rampe as f32).min(1.0);
            let t = i as f32 / rate as f32;
            0.2 * weich * (2.0 * std::f32::consts::PI * 440.0 * t).sin()
        })
        .collect()
}

/// Whether system audio ("PC-Ton") can be recorded on this machine.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct PcTonStand {
    pub verfuegbar: bool,
    /// One-sentence German reason when `verfuegbar` is false.
    pub grund: Option<String>,
}

impl PcTonStand {
    pub fn ja() -> Self {
        Self {
            verfuegbar: true,
            grund: None,
        }
    }

    pub fn nein(grund: impl Into<String>) -> Self {
        Self {
            verfuegbar: false,
            grund: Some(grund.into()),
        }
    }
}

/// Picks the monitor source for `standard_sink` from `pactl list short sources` output,
/// falling back to the first `.monitor` source if the default sink is missing.
pub fn monitor_quelle(quellen_liste: &str, standard_sink: Option<&str>) -> Option<String> {
    let monitors: Vec<&str> = quellen_liste
        .lines()
        .filter_map(|zeile| {
            zeile
                .split('\t')
                .nth(1)
                .or_else(|| zeile.split_whitespace().nth(1))
        })
        .map(str::trim)
        .filter(|name| name.ends_with(".monitor"))
        .collect();
    if let Some(sink) = standard_sink.map(str::trim).filter(|s| !s.is_empty()) {
        let ziel = format!("{sink}.monitor");
        if let Some(m) = monitors.iter().find(|&&n| n == ziel) {
            return Some((*m).to_string());
        }
    }
    monitors.first().map(|&n| n.to_string())
}

/// Decodes complete little-endian `f32` PCM samples from `rest` + `neu`, keeping trailing bytes
/// for the next chunk so sample boundaries never drift.
pub fn pcm_f32le(rest: &mut Vec<u8>, neu: &[u8]) -> Vec<f32> {
    rest.extend_from_slice(neu);
    let n = rest.len() / 4;
    let proben = rest[..n * 4]
        .as_chunks::<4>()
        .0
        .iter()
        .map(|&b| f32::from_le_bytes(b))
        .collect();
    rest.drain(..n * 4);
    proben
}

#[cfg(test)]
mod tests {
    use super::*;

    fn namen() -> Vec<String> {
        vec!["Eingebaut".into(), "Headset".into()]
    }

    #[test]
    fn no_wish_means_the_system_default_without_a_note() {
        let t = Treffer {
            index: None,
            ausgewichen: false,
        };
        assert_eq!(waehle(&namen(), None), t);
        assert_eq!(waehle(&namen(), Some("")), t);
    }

    #[test]
    fn a_present_device_is_found_by_name() {
        let t = waehle(&namen(), Some("Headset"));
        assert_eq!(
            t,
            Treffer {
                index: Some(1),
                ausgewichen: false
            }
        );
    }

    #[test]
    fn an_unplugged_device_falls_back_and_says_so() {
        let t = waehle(&namen(), Some("USB-Mikrofon"));
        assert_eq!(
            t,
            Treffer {
                index: None,
                ausgewichen: true
            }
        );
    }

    #[test]
    fn the_meter_is_silent_on_silence_and_full_at_the_peak() {
        assert_eq!(pegel(&[]), 0.0);
        assert_eq!(pegel(&[0.0, 0.0]), 0.0);
        assert_eq!(pegel(&[0.1, -1.0, 0.3]), 1.0);
        assert!(pegel(&[0.05, -0.04]) > 0.2);
        assert_eq!(pegel(&[2.0]), 1.0);
    }

    #[test]
    fn the_test_tone_is_short_audible_and_starts_and_ends_at_zero() {
        let ton = testton(48_000);
        assert_eq!(ton.len(), 19_200);
        assert_eq!(ton[0], 0.0);
        assert!(ton[ton.len() - 1].abs() < 0.01);
        assert!(pegel(&ton) > 0.3);
    }

    #[test]
    fn pc_ton_stand_sets_availability_and_reason() {
        assert_eq!(
            PcTonStand::ja(),
            PcTonStand {
                verfuegbar: true,
                grund: None
            }
        );
        let nein = PcTonStand::nein("Kein Monitor.");
        assert!(!nein.verfuegbar);
        assert_eq!(nein.grund.as_deref(), Some("Kein Monitor."));
    }

    #[test]
    fn monitor_quelle_prefers_default_sink_and_ignores_microphones() {
        let liste = "\
49\talsa_output.hdmi.monitor\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED
50\talsa_input.mic\tPipeWire\ts32le 1ch 48000Hz\tSUSPENDED
51\talsa_output.usb.monitor\tPipeWire\ts32le 2ch 48000Hz\tRUNNING
";
        assert_eq!(
            monitor_quelle(liste, Some("alsa_output.usb\n")).as_deref(),
            Some("alsa_output.usb.monitor")
        );
        assert_eq!(
            monitor_quelle(liste, Some("nicht_da")).as_deref(),
            Some("alsa_output.hdmi.monitor")
        );
        assert_eq!(
            monitor_quelle(liste, None).as_deref(),
            Some("alsa_output.hdmi.monitor")
        );
        assert_eq!(
            monitor_quelle(
                "50\talsa_input.mic\tPipeWire\ts32le 1ch 48000Hz\tSUSPENDED\n",
                None
            ),
            None
        );
        assert_eq!(monitor_quelle("", Some("x")), None);
    }

    #[test]
    fn pcm_f32le_carries_partial_bytes_across_chunks() {
        let a = 0.25f32.to_le_bytes();
        let b = (-0.5f32).to_le_bytes();
        let mut rest = Vec::new();
        let first = pcm_f32le(&mut rest, &[a[0], a[1], a[2]]);
        assert!(first.is_empty());
        let second = pcm_f32le(&mut rest, &[a[3], b[0], b[1]]);
        assert_eq!(second, vec![0.25]);
        let third = pcm_f32le(&mut rest, &[b[2], b[3]]);
        assert_eq!(third, vec![-0.5]);
        assert!(rest.is_empty());
    }
}
