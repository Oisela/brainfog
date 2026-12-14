use super::*;

/// 4 s: 440 Hz in the first second, silence in the second, 880 Hz in the last two. Made with
/// ffmpeg (`aevalsrc`), each file a few KB; the wav is written by the test itself.
fn testdatei(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src/vorlesung/datei/testdaten")
        .join(name)
}

/// A stereo wav of 44.1 kHz with the same four seconds, the right channel at half level.
fn wav(ordner: &Path) -> PathBuf {
    let rate = 44_100u32;
    let mut daten = Vec::new();
    for i in 0..(4 * rate) {
        let t = f64::from(i) / f64::from(rate);
        let l = match t {
            t if t < 1.0 => 0.5 * (2.0 * std::f64::consts::PI * 440.0 * t).sin(),
            t if t < 2.0 => 0.0,
            t => 0.5 * (2.0 * std::f64::consts::PI * 880.0 * t).sin(),
        };
        for k in [1.0, 0.5] {
            daten.extend_from_slice(&((l * k * 32767.0) as i16).to_le_bytes());
        }
    }
    let mut w = Vec::new();
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + daten.len() as u32).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&rate.to_le_bytes());
    w.extend_from_slice(&(rate * 4).to_le_bytes());
    w.extend_from_slice(&4u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&(daten.len() as u32).to_le_bytes());
    w.extend_from_slice(&daten);
    let pfad = ordner.join("ton.wav");
    std::fs::write(&pfad, w).unwrap();
    pfad
}

fn effektiv(p: &[f32]) -> f32 {
    (p.iter().map(|x| x * x).sum::<f32>() / p.len().max(1) as f32).sqrt()
}

fn alles(pfad: &Path) -> Vec<f32> {
    let mut l = DateiLeser::oeffnen(pfad).unwrap();
    let mut alle = Vec::new();
    while let Some((start, p)) = l.fenster(1).unwrap() {
        assert_eq!(start, alle.len());
        alle.extend(p);
    }
    alle
}

fn pruefe_form(pfad: &Path) {
    let name = pfad.file_name().unwrap().to_string_lossy().to_string();
    assert_eq!(dauer(pfad).unwrap(), 4, "{name}");
    let p = alles(pfad);
    let rate = RATE as usize;
    // Four seconds at 16 kHz, give or take what the codec adds or trims at the ends.
    assert!(p.len().abs_diff(4 * rate) < rate / 4, "{name}: {}", p.len());
    // Tone, silence, tone: lossy codecs keep the shape, and the right channel only halves it.
    assert!(effektiv(&p[rate / 4..rate * 3 / 4]) > 0.15, "{name}");
    assert!(effektiv(&p[rate * 5 / 4..rate * 7 / 4]) < 0.02, "{name}");
    assert!(effektiv(&p[rate * 9 / 4..rate * 15 / 4]) > 0.15, "{name}");
}

#[test]
fn every_format_gives_four_seconds_of_mono_at_16_khz() {
    let dir = tempfile::tempdir().unwrap();
    pruefe_form(&wav(dir.path()));
    for n in ["ton.mp3", "ton.m4a", "ton.mp4", "ton.ogg"] {
        pruefe_form(&testdatei(n));
    }
}

#[test]
fn a_video_is_read_by_its_sound_track_only() {
    let p = alles(&testdatei("ton.mp4"));
    assert!(effektiv(&p) > 0.1);
}

#[test]
fn going_on_from_a_second_starts_there_with_the_same_sound() {
    let pfad = testdatei("ton.m4a");
    let ganz = alles(&pfad);
    let rate = RATE as usize;
    let mut l = DateiLeser::oeffnen(&pfad).unwrap();
    l.ab(2).unwrap();
    let (start, p) = l.fenster(1).unwrap().unwrap();
    assert_eq!(start, 2 * rate);
    assert_eq!(p, ganz[2 * rate..3 * rate]);
    // Past the end: nothing, and no error.
    l.ab(100).unwrap();
    assert!(l.fenster(1).unwrap().is_none());
}

#[test]
fn what_is_no_sound_is_refused_in_words() {
    let dir = tempfile::tempdir().unwrap();
    let text = dir.path().join("brief.mp3");
    std::fs::write(&text, "Sehr geehrte Damen und Herren, das ist kein Ton.").unwrap();
    let f = dauer(&text).unwrap_err().to_string();
    assert!(f.contains("kennt die App nicht"), "{f}");
    assert!(DateiLeser::oeffnen(&dir.path().join("weg.mp3")).is_err());
}

#[test]
fn the_file_is_only_remembered_never_copied_and_found_while_it_lies_there() {
    let dir = tempfile::tempdir().unwrap();
    let ton = dir.path().join("ton");
    std::fs::create_dir_all(&ton).unwrap();
    let id = Id::new();
    let datei = dir.path().join("vo.mp3");
    std::fs::copy(testdatei("ton.mp3"), &datei).unwrap();
    assert!(!klang_da(&ton, id));
    quelle_merken(&ton, id, &datei).unwrap();
    assert!(klang_da(&ton, id));
    assert!(matches!(klang_oeffnen(&ton, id).unwrap(), Klang::Datei(_)));
    // Only the note is in the folder of the sound, no copy of the file.
    let namen: Vec<_> = std::fs::read_dir(&ton)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(namen, [std::ffi::OsString::from(format!("{id}.quelle"))]);
    // The file is gone: the lecture says so instead of failing somewhere deep.
    std::fs::remove_file(&datei).unwrap();
    assert!(!klang_da(&ton, id));
    assert!(klang_oeffnen(&ton, id).is_err());
}

#[test]
fn herunter_lehnt_rate_null_ab() {
    assert!(matches!(Herunter::neu(0), Err(Error::Rejected(_))));
}

#[test]
fn lesefehler_kein_eof_wird_zurueckgegeben() {
    use std::io::{Cursor, Error as IoError, ErrorKind, Read, Seek, SeekFrom};
    use symphonia::core::io::MediaSource;

    struct FehlerQuelle {
        daten: Cursor<Vec<u8>>,
        abbruch_ab: u64,
    }

    impl Read for FehlerQuelle {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.daten.position() >= self.abbruch_ab {
                return Err(IoError::new(ErrorKind::BrokenPipe, "Platte weg"));
            }
            let max = (self.abbruch_ab - self.daten.position()) as usize;
            let n = buf.len().min(max);
            self.daten.read(&mut buf[..n])
        }
    }

    impl Seek for FehlerQuelle {
        fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
            self.daten.seek(pos)
        }
    }

    impl MediaSource for FehlerQuelle {
        fn is_seekable(&self) -> bool {
            false
        }

        fn byte_len(&self) -> Option<u64> {
            None
        }
    }

    let dir = tempfile::tempdir().unwrap();
    let wav_daten = std::fs::read(wav(dir.path())).unwrap();
    assert!(wav_daten.len() > 200_000);

    // Non-EOF I/O error mid-stream must propagate as an error, not silently truncate.
    let quelle = FehlerQuelle {
        daten: Cursor::new(wav_daten.clone()),
        abbruch_ab: 100_000,
    };
    let mss = MediaSourceStream::new(Box::new(quelle), Default::default());
    let mut hint = Hint::new();
    hint.with_extension("wav");
    let format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .unwrap();
    let spur = format.default_track(TrackType::Audio).unwrap();
    let params = spur.codec_params.as_ref().unwrap().audio().unwrap();
    let decoder = symphonia::default::get_codecs()
        .make_audio_decoder(params, &AudioDecoderOptions::default())
        .unwrap();
    let spur = spur.id;
    let mut leser = DateiLeser {
        strom: Strom {
            format,
            decoder,
            spur,
        },
        herunter: None,
        vorrat: VecDeque::new(),
        position: 0,
        ende: false,
    };
    let mut ergebnis = Ok(());
    while let Ok(Some(_)) = leser.fenster(1).inspect_err(|e| {
        ergebnis = Err(e.to_string());
    }) {}
    let msg = ergebnis.expect_err("Nicht-EOF-Lesefehler muss gemeldet werden");
    assert!(msg.contains("Beim Lesen"), "{msg}");

    // Truncated file (UnexpectedEof) still reads cleanly up to the cut.
    let abgeschnitten = dir.path().join("kurz.wav");
    std::fs::write(&abgeschnitten, &wav_daten[..100_000]).unwrap();
    let p = alles(&abgeschnitten);
    assert!(!p.is_empty());
}
