use std::time::Instant;

use flacenc::component::Decode;

use super::*;

/// A tone with a little noise, like a voice: FLAC cannot shrink it to nothing.
fn ton(start: usize, n: usize) -> Vec<f32> {
    (start..start + n)
        .map(|i| {
            let t = i as f32 / RATE as f32;
            0.3 * (t * 440.0 * std::f32::consts::TAU).sin()
                + 0.01 * (((i * 7919) % 1000) as f32 / 500.0 - 1.0)
        })
        .collect()
}

/// The samples of a finished file, decoded again.
fn lies(pfad: &Path) -> Vec<i32> {
    let daten = std::fs::read(pfad).unwrap();
    assert_eq!(&daten[..4], b"fLaC");
    let mut proben = Vec::new();
    let laenge = ganze_bloecke(&daten[..], pfad, |f| proben.extend(f.decode())).unwrap();
    assert_eq!(laenge, daten.len() as u64, "Rest nach dem letzten Block");
    proben
}

#[test]
fn schreiben_und_wieder_lesen() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let mut s = TonSchreiber::neu(dir.path(), id).unwrap();
    assert!(teil_pfad(dir.path(), id).exists());
    let probe = ton(0, 3 * RATE as usize + 123);
    for stueck in probe.chunks(1000) {
        s.schreibe(stueck).unwrap();
    }
    assert_eq!(s.sekunden(), 3);
    assert_eq!(s.audio_ms(), 3007);
    let (pfad, sekunden) = s.beende().unwrap();
    assert_eq!((pfad.clone(), sekunden), (fertig_pfad(dir.path(), id), 3));
    assert!(!teil_pfad(dir.path(), id).exists());
    let zurueck = lies(&pfad);
    assert_eq!(zurueck.len(), probe.len());
    for (a, b) in probe.iter().zip(&zurueck) {
        assert_eq!((a * f32::from(i16::MAX)).round() as i32, *b);
    }
    // The same lecture cannot record twice over its sound.
    assert!(TonSchreiber::neu(dir.path(), id).is_err());
}

#[test]
fn nach_absturz_bleibt_alles_bis_zum_letzten_ganzen_block() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let mut s = TonSchreiber::neu(dir.path(), id).unwrap();
    s.schreibe(&ton(0, 10 * BLOCK + 50)).unwrap();
    // A crash: the writer is gone without `beende`, and the last block was half written.
    drop(s);
    let teil = teil_pfad(dir.path(), id);
    let laenge = std::fs::metadata(&teil).unwrap().len();
    let datei = OpenOptions::new().append(true).open(&teil).unwrap();
    let mut halber = std::fs::read(&teil).unwrap()[kopf(0).unwrap().len()..][..300].to_vec();
    halber[0] = 0xff;
    (&datei).write_all(&halber).unwrap();
    assert!(std::fs::metadata(&teil).unwrap().len() > laenge);

    assert_eq!(angefangene(dir.path()).unwrap(), vec![id]);
    let (pfad, _) = retten(dir.path(), id).unwrap();
    assert!(angefangene(dir.path()).unwrap().is_empty());
    assert_eq!(std::fs::metadata(&pfad).unwrap().len(), laenge);
    assert_eq!(lies(&pfad).len(), 10 * BLOCK);
}

#[test]
fn absturz_vor_dem_ersten_block_gibt_leeren_ton() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    drop(TonSchreiber::neu(dir.path(), id).unwrap());
    let (pfad, sekunden) = retten(dir.path(), id).unwrap();
    assert_eq!(sekunden, 0);
    assert!(lies(&pfad).is_empty());
}

/// Two hours of made-up sound in the pieces the app hands over: memory holds one block at most,
/// the file grows the whole time, and it encodes faster than real time.
#[test]
fn zwei_stunden_speicher_bleibt_flach() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let mut s = TonSchreiber::neu(dir.path(), id).unwrap();
    let stueck = RATE as usize / 2;
    let probe = ton(0, stueck);
    let teil = teil_pfad(dir.path(), id);
    let start = Instant::now();
    let mut groesse = 0;
    for i in 0..(2 * 3600 * 2) {
        s.schreibe(&probe).unwrap();
        assert!(
            s.im_speicher() <= BLOCK,
            "Puffer wächst: {}",
            s.im_speicher()
        );
        if i % 1200 == 1199 {
            let jetzt = std::fs::metadata(&teil).unwrap().len();
            assert!(jetzt > groesse, "Datei wächst nicht mit");
            groesse = jetzt;
        }
    }
    let (pfad, sekunden) = s.beende().unwrap();
    assert_eq!(sekunden, 2 * 3600);
    let dauer = start.elapsed();
    assert!(dauer.as_secs() < 2 * 3600 / 4, "zu langsam: {dauer:?}");
    let bytes = std::fs::metadata(&pfad).unwrap().len();
    let roh = 2 * 3600 * RATE as u64 * 2;
    assert!(bytes < roh, "nicht komprimiert: {bytes} von {roh}");
}

#[test]
fn pause_wird_nicht_aufgenommen_und_stopp_beendet() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let s = TonSchreiber::neu(dir.path(), id).unwrap();
    let st = Steuerung::default();
    let mut runde = 0;
    let sekunde = ton(0, RATE as usize);
    let (pfad, sekunden) = aufnehmen(s, &st, Duration::ZERO, || {
        runde += 1;
        // Rounds 1-2 record, 3-4 are paused, 5-6 record again, then stop.
        match runde {
            3 => st.pause(true),
            5 => st.pause(false),
            6 => st.stopp(),
            _ => {}
        }
        sekunde.clone()
    })
    .unwrap();
    assert_eq!(runde, 6);
    assert_eq!(sekunden, 4);
    assert_eq!(st.sekunden(), 4);
    assert_eq!(st.audio_ms(), 4000);
    assert_eq!(lies(&pfad).len(), 4 * RATE as usize);
}

#[test]
fn audio_ms_tracks_subseconds_and_ignores_pauses() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let s = TonSchreiber::neu(dir.path(), id).unwrap();
    let st = Steuerung::default();
    let mut runde = 0;
    let viertel = ton(0, RATE as usize / 4);
    let (_, sekunden) = aufnehmen(s, &st, Duration::ZERO, || {
        runde += 1;
        match runde {
            2 => st.pause(true),
            3 => st.pause(false),
            4 => st.stopp(),
            _ => {}
        }
        viertel.clone()
    })
    .unwrap();
    assert_eq!(runde, 4);
    assert_eq!(sekunden, 0);
    assert_eq!(st.sekunden(), 0);
    assert_eq!(st.audio_ms(), 750);
}

#[test]
fn aufnehmen_fallbar_bricht_bei_quellenfehler_ab_ohne_umzubenennen() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let s = TonSchreiber::neu(dir.path(), id).unwrap();
    let st = Steuerung::default();
    let mut runde = 0;
    let ergebnis = aufnehmen_fallbar(s, &st, Duration::ZERO, || {
        runde += 1;
        if runde == 1 {
            Ok(ton(0, RATE as usize))
        } else {
            Err(crate::Error::Rejected("Quelle abgebrochen".into()))
        }
    });
    assert!(ergebnis
        .unwrap_err()
        .to_string()
        .contains("Quelle abgebrochen"));
    assert_eq!(st.sekunden(), 1);
    assert!(teil_pfad(dir.path(), id).exists());
    assert!(!fertig_pfad(dir.path(), id).exists());
}

#[test]
fn leser_gibt_den_ton_in_fenstern_zurueck() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let mut s = TonSchreiber::neu(dir.path(), id).unwrap();
    let probe = ton(0, 70 * RATE as usize + 10);
    s.schreibe(&probe).unwrap();
    let (pfad, _) = s.beende().unwrap();

    let mut l = Leser::oeffnen(&pfad).unwrap();
    let mut alle = Vec::new();
    let mut starts = Vec::new();
    while let Some((start, stueck)) = l.fenster(30).unwrap() {
        starts.push(start);
        alle.extend(stueck);
    }
    // Windows end at whole blocks, so each is a little over 30 s.
    assert_eq!(starts.len(), 3);
    assert_eq!(starts[0], 0);
    assert_eq!(alle.len(), probe.len());
    for (a, b) in probe.iter().zip(&alle) {
        assert!((a - b).abs() < 1e-4);
    }

    // From the middle on: starts at the block the second falls in.
    let mut l = Leser::oeffnen(&pfad).unwrap();
    l.ab(40).unwrap();
    let (start, _) = l.fenster(5).unwrap().unwrap();
    assert!(start <= 40 * RATE as usize && start + BLOCK > 40 * RATE as usize);
    assert!(Leser::oeffnen(&dir.path().join("fehlt.flac")).is_err());
}

#[test]
fn retten_streamt_ueber_mehrere_lesebloecke() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let mut s = TonSchreiber::neu(dir.path(), id).unwrap();
    let teil = teil_pfad(dir.path(), id);
    let block = ton(0, BLOCK);
    let mut bloecke = 0usize;
    while std::fs::metadata(&teil).unwrap().len() <= LESEN as u64 + 32_768 {
        s.schreibe(&block).unwrap();
        bloecke += 1;
    }
    drop(s);

    let gute_laenge = std::fs::metadata(&teil).unwrap().len();
    assert!(gute_laenge > LESEN as u64);
    let mut f = OpenOptions::new().append(true).open(&teil).unwrap();
    f.write_all(&[0xff; 300]).unwrap();
    drop(f);

    let (pfad, sekunden) = retten(dir.path(), id).unwrap();
    assert_eq!(pfad, fertig_pfad(dir.path(), id));
    assert!(!teil.exists());
    assert_eq!(std::fs::metadata(&pfad).unwrap().len(), gute_laenge);
    assert_eq!(sekunden, (bloecke * BLOCK / RATE as usize) as u32);
    assert_eq!(lies(&pfad).len(), bloecke * BLOCK);
}

#[test]
fn leser_bricht_bei_uebergrossem_unvollstaendigem_block_mit_fehler_ab() {
    let dir = tempfile::tempdir().unwrap();
    let id = Id::new();
    let mut s = TonSchreiber::neu(dir.path(), id).unwrap();
    s.schreibe(&ton(0, BLOCK)).unwrap();
    let (echt, _) = s.beende().unwrap();
    let daten = std::fs::read(&echt).unwrap();
    let kopf_len = kopf(0).unwrap().len();
    let info = stream_info(0).unwrap();

    // Find a prefix of a real frame that triggers `Incomplete` when padded with 0x00 (unary Rice zeros).
    let frame = &daten[kopf_len..];
    let mut kaputt = Vec::new();
    for cut in 8..frame.len().min(64) {
        let mut probe = frame[..cut].to_vec();
        probe.resize(4096, 0x00);
        if matches!(
            parser::frame::<()>(&info, true)(&probe),
            Err(nom::Err::Incomplete(_))
        ) {
            kaputt = frame[..cut].to_vec();
            break;
        }
    }
    assert!(!kaputt.is_empty(), "konnte kein Incomplete-Muster erzeugen");

    let kaputt_pfad = dir.path().join("kaputt.flac");
    let mut f = File::create(&kaputt_pfad).unwrap();
    f.write_all(&daten[..kopf_len]).unwrap();
    f.write_all(&kaputt).unwrap();
    f.write_all(&vec![0x00; MAX_PUFFER + LESEN]).unwrap();
    drop(f);

    let mut l = Leser::oeffnen(&kaputt_pfad).unwrap();
    let err = l.fenster(1).unwrap_err().to_string();
    assert!(err.contains("Pufferlimit"), "{err}");
    assert!(l.puffer.len() <= MAX_PUFFER + LESEN);
}
