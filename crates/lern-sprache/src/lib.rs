//! Speech to text that stays on the machine.
//!
//! Three small parts: [`audio`] prepares what a microphone delivers, [`modell`] knows the model
//! files the learner downloads on purpose, and [`Whisper`] turns speech into text with `candle`,
//! pure Rust and thus without a C++ toolchain on the machines that build the app. [`Voxtral`]
//! runs on `candle` too, [`Parakeet`] on ONNX Runtime (feature `parakeet`).
//!
//! [`Erkenner`] is the seam: everything around it runs in tests without a model or a microphone.
//! Audio only ever lives in memory here, nothing in this crate writes it anywhere.

pub mod audio;
pub mod endpunkt;
pub mod gemini_transcribe;
pub mod geraete;
pub mod live;
pub mod modell;
#[cfg(feature = "parakeet")]
mod parakeet;
pub mod strecken;
mod voxtral;
mod whisper;

use std::path::Path;
#[cfg(feature = "parakeet")]
use std::sync::OnceLock;

use modell::ModellVariante;
#[cfg(feature = "parakeet")]
pub use parakeet::Parakeet;
pub use voxtral::Voxtral;
pub use whisper::Whisper;

/// Process-wide ONNX Runtime environment shared by Parakeet, Silero VAD and Smart Turn:
/// `ort` allows only one environment per process.
#[cfg(feature = "parakeet")]
pub(crate) fn ort_umgebung() -> Result<&'static ort::environment::Environment, Fehler> {
    static UMGEBUNG: OnceLock<Result<ort::environment::Environment, String>> = OnceLock::new();
    UMGEBUNG
        .get_or_init(|| ort::init().build().map_err(|e| e.to_string()))
        .as_ref()
        .map_err(|e| Fehler::Modell(e.clone()))
}

/// Wording is German because the app shows these messages as they are.
#[derive(Debug, thiserror::Error)]
pub enum Fehler {
    #[error("Das Sprachmodell ist unvollständig oder beschädigt ({0}). Lade es unter Einstellungen › Tutor & Stimme neu.")]
    Modell(String),
    #[error("Die Spracherkennung ist fehlgeschlagen: {0}")]
    Erkennung(String),
    #[error("Die Modelldatei ließ sich nicht schreiben: {0}")]
    Datei(#[from] std::io::Error),
}

impl Fehler {
    pub fn code(&self) -> &'static str {
        match self {
            Fehler::Modell(_) => "SPRACHE_MODELL_DEFEKT",
            Fehler::Erkennung(_) => "SPRACHE_ERKENNUNG",
            Fehler::Datei(_) => "SPRACHE_DATEI",
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if !sprache.trim().to_ascii_lowercase().starts_with("en") {
            return self.to_string();
        }
        match self {
            Fehler::Modell(detail) => format!(
                "The speech model is incomplete or damaged ({detail}). Reload it in Settings › Tutor & Voice."
            ),
            Fehler::Erkennung(detail) => format!("Speech recognition failed: {detail}"),
            Fehler::Datei(e) => format!("Could not write the model file: {e}"),
        }
    }
}

/// Turns one piece of speech into text. `pcm` is mono at [`audio::RATE`] and at most
/// [`audio::MAX_ABSCHNITT`] samples long.
pub trait Erkenner {
    fn erkenne(&mut self, pcm: &[f32]) -> Result<String, Fehler>;
}

/// Loads the model of `variante` from its folder. Takes seconds and the model's size in memory, so
/// a caller loads it once per recording, not per piece.
pub fn laden(variante: ModellVariante, ordner: &Path) -> Result<Box<dyn Erkenner + Send>, Fehler> {
    Ok(match variante {
        ModellVariante::Turbo | ModellVariante::Base => Box::new(Whisper::laden(ordner)?),
        ModellVariante::Voxtral => Box::new(Voxtral::laden(ordner)?),
        #[cfg(feature = "parakeet")]
        ModellVariante::Parakeet => Box::new(Parakeet::laden(ordner)?),
        #[cfg(not(feature = "parakeet"))]
        ModellVariante::Parakeet => {
            return Err(Fehler::Erkennung(
                "Parakeet ist in diesem Build nicht eingebaut.".into(),
            ))
        }
    })
}

/// The text of a whole recording, mono at [`audio::RATE`]. Empty if nothing was to hear: a model
/// fed with silence invents sentences, so it is not asked at all. `fortschritt` hears before each
/// piece how many are done and how many there are; a long recording takes its time on a laptop.
pub fn aufschreiben(
    erkenner: &mut dyn Erkenner,
    pcm: &[f32],
    fortschritt: &mut dyn FnMut(usize, usize),
) -> Result<String, Fehler> {
    let teile: Vec<String> = stuecke(erkenner, pcm, fortschritt)?
        .into_iter()
        .map(|(_, t)| t)
        .collect();
    Ok(teile.join(" "))
}

/// Like [`aufschreiben`], but each piece on its own with its first sample in `pcm`: a lecture keeps
/// where in the recording each piece was said (VL4). Silent and empty pieces are left out.
pub fn stuecke(
    erkenner: &mut dyn Erkenner,
    pcm: &[f32],
    fortschritt: &mut dyn FnMut(usize, usize),
) -> Result<Vec<(usize, String)>, Fehler> {
    let mut teile = Vec::new();
    let abschnitte = audio::abschnitte(pcm);
    let gesamt = abschnitte.len();
    for (fertig, abschnitt) in abschnitte.into_iter().enumerate() {
        fortschritt(fertig, gesamt);
        let start = abschnitt.start;
        let stueck = &pcm[abschnitt];
        if audio::still(stueck) {
            continue;
        }
        let text = erkenner.erkenne(stueck)?;
        let text = text.trim();
        if !text.is_empty() {
            teile.push((start, text.to_string()));
        }
    }
    Ok(teile)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Says how long each piece was, so the test sees what reached the model.
    #[derive(Default)]
    struct Attrappe {
        laengen: Vec<usize>,
    }

    impl Erkenner for Attrappe {
        fn erkenne(&mut self, pcm: &[f32]) -> Result<String, Fehler> {
            self.laengen.push(pcm.len());
            Ok(format!(" Stück {} ", self.laengen.len()))
        }
    }

    fn ton(sekunden: usize) -> Vec<f32> {
        (0..sekunden * audio::RATE as usize)
            .map(|i| 0.3 * (i as f32 * 0.2).sin())
            .collect()
    }

    #[test]
    fn pieces_keep_where_they_start() {
        let mut pcm = ton(70);
        // The middle is silent: no piece, no call.
        for p in &mut pcm[31 * audio::RATE as usize..59 * audio::RATE as usize] {
            *p = 0.0;
        }
        let mut e = Attrappe::default();
        let teile = stuecke(&mut e, &pcm, &mut |_, _| {}).unwrap();
        assert_eq!(teile.len(), e.laengen.len());
        assert_eq!(teile[0], (0, "Stück 1".to_string()));
        assert!(teile.windows(2).all(|w| w[0].0 < w[1].0));
        assert!(teile.last().unwrap().0 >= 30 * audio::RATE as usize);
    }

    #[test]
    fn a_long_recording_comes_back_as_one_text_from_several_pieces() {
        let pcm = ton(70);
        let mut e = Attrappe::default();
        let mut gehoert = Vec::new();
        let text = aufschreiben(&mut e, &pcm, &mut |f, g| gehoert.push((f, g))).unwrap();
        assert_eq!(text, "Stück 1 Stück 2 Stück 3");
        assert_eq!(gehoert, [(0, 3), (1, 3), (2, 3)]);
        assert_eq!(e.laengen.iter().sum::<usize>(), pcm.len());
        assert!(e.laengen.iter().all(|&l| l <= audio::MAX_ABSCHNITT));
    }

    #[test]
    fn silence_never_reaches_the_model() {
        let mut e = Attrappe::default();
        let stille = vec![0.0; audio::RATE as usize * 5];
        let text = aufschreiben(&mut e, &stille, &mut |_, _| {}).unwrap();
        assert_eq!(text, "");
        assert!(e.laengen.is_empty());
    }

    #[test]
    fn a_silent_piece_of_a_long_recording_is_skipped() {
        let mut pcm = ton(10);
        pcm.extend(vec![0.0; audio::RATE as usize * 70]);
        pcm.extend(ton(10));
        let mut e = Attrappe::default();
        aufschreiben(&mut e, &pcm, &mut |_, _| {}).unwrap();
        assert!(e.laengen.len() < audio::abschnitte(&pcm).len());
    }

    #[test]
    fn an_error_of_the_model_comes_through() {
        struct Kaputt;
        impl Erkenner for Kaputt {
            fn erkenne(&mut self, _: &[f32]) -> Result<String, Fehler> {
                Err(Fehler::Erkennung("x".into()))
            }
        }
        assert!(aufschreiben(&mut Kaputt, &ton(1), &mut |_, _| {}).is_err());
    }

    #[test]
    fn sprache_error_codes_and_localized_messages() {
        let faelle = [
            Fehler::Modell("missing weights".into()),
            Fehler::Erkennung("decode failed".into()),
            Fehler::Datei(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "denied",
            )),
        ];
        let mut codes = std::collections::BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        let modell = Fehler::Modell("checksum".into());
        assert_eq!(modell.code(), "SPRACHE_MODELL_DEFEKT");
        assert!(modell
            .to_string()
            .contains("Einstellungen › Tutor & Stimme"));
        assert!(modell
            .meldung("de")
            .contains("Einstellungen › Tutor & Stimme"));
        assert!(modell.meldung("en").contains("Settings › Tutor & Voice"));
    }
}
