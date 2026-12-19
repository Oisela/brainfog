//! The microphone behind the small [`Mikrofon`] interface of `sprache`: `cpal` talks to WASAPI on
//! Windows and ALSA on Linux (PipeWire and PulseAudio serve ALSA clients). Native capture, not
//! `getUserMedia` in the webview: under WebKitGTK that is switched off until the app reaches into
//! the GTK settings, needs GStreamer plugins on the machine, and would have to carry the samples
//! through the IPC afterwards.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;

use cpal::traits::{DeviceTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, SampleFormat, SizedSample};

use crate::sprache::{Aufgenommen, Aufnahme, Mikrofon, MAX_SEKUNDEN};

const KEIN_MIKROFON: &str = "Es wurde kein Mikrofon gefunden. Schließ eins an oder wähle in den Systemeinstellungen ein Eingabegerät.";
const KEINE_ERLAUBNIS: &str = "Die App darf das Mikrofon nicht benutzen. Erlaube es unter Windows in Einstellungen › Datenschutz und Sicherheit › Mikrofon für Desktop-Apps.";
const BELEGT: &str =
    "Das Mikrofon ist gerade belegt. Beende die andere Aufnahme und versuch es noch einmal.";

/// One sentence that says what to do. WASAPI hands `E_ACCESSDENIED` through as a backend error
/// with its code in the text, so the code counts as well as the kind.
pub fn mikrofon_satz(art: ErrorKind, text: &str) -> String {
    match art {
        ErrorKind::PermissionDenied => KEINE_ERLAUBNIS.to_string(),
        _ if text.contains("0x80070005") => KEINE_ERLAUBNIS.to_string(),
        ErrorKind::DeviceBusy => BELEGT.to_string(),
        ErrorKind::DeviceNotAvailable | ErrorKind::HostUnavailable => KEIN_MIKROFON.to_string(),
        _ => format!("Das Mikrofon ließ sich nicht öffnen: {text}"),
    }
}

fn satz(e: cpal::Error) -> String {
    mikrofon_satz(e.kind(), &e.to_string())
}

/// The highest level (0 to 1, as the meter shows it, `lern_sprache::geraete::pegel`) that the open
/// microphone delivered since it was last read, as the bits of an `f32`. A level is never negative,
/// so the bits order like the numbers and `fetch_max` keeps the peak. Taken from the stream that
/// records anyway: a second device opened for a meter could disturb dictation and the live mode.
static SPITZE: AtomicU32 = AtomicU32::new(0);

/// The peak since the last call, 0 while nothing arrives (no recording, or a microphone that is silent).
pub fn spitze_lesen() -> f32 {
    f32::from_bits(SPITZE.swap(0, Ordering::Relaxed))
}

/// Mixes one callback's samples to mono onto `puffer`. A full buffer takes nothing more: speech
/// beyond the limit is lost rather than memory running out.
pub fn sammle(puffer: &Mutex<Vec<f32>>, proben: &[f32], kanaele: usize, rate: u32) {
    let platz = MAX_SEKUNDEN as usize * rate as usize;
    let mono = lern_sprache::audio::mono(proben, kanaele);
    SPITZE.fetch_max(
        lern_sprache::geraete::pegel(&mono).to_bits(),
        Ordering::Relaxed,
    );
    let mut puffer = puffer.lock().unwrap_or_else(|e| e.into_inner());
    let frei = platz.saturating_sub(puffer.len());
    puffer.extend_from_slice(&mono[..mono.len().min(frei)]);
}

fn baue<T>(
    geraet: &cpal::Device,
    konfig: cpal::StreamConfig,
    puffer: Arc<Mutex<Vec<f32>>>,
) -> Result<cpal::Stream, cpal::Error>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let kanaele = usize::from(konfig.channels);
    let rate = konfig.sample_rate;
    geraet.build_input_stream(
        konfig,
        move |daten: &[T], _: &cpal::InputCallbackInfo| {
            let proben: Vec<f32> = daten.iter().map(|p| p.to_sample::<f32>()).collect();
            sammle(&puffer, &proben, kanaele, rate);
        },
        // A hiccup or a lost device ends in less audio, which `sprache_stopp` handles.
        |e| eprintln!("Mikrofon: {e}"),
        None,
    )
}

fn baue_format(
    geraet: &cpal::Device,
    format: SampleFormat,
    konfig: cpal::StreamConfig,
    puffer: Arc<Mutex<Vec<f32>>>,
    quelle: &str,
) -> Result<cpal::Stream, String> {
    let strom = match format {
        SampleFormat::F32 => baue::<f32>(geraet, konfig, puffer),
        SampleFormat::F64 => baue::<f64>(geraet, konfig, puffer),
        SampleFormat::I8 => baue::<i8>(geraet, konfig, puffer),
        SampleFormat::I16 => baue::<i16>(geraet, konfig, puffer),
        SampleFormat::I32 => baue::<i32>(geraet, konfig, puffer),
        SampleFormat::U8 => baue::<u8>(geraet, konfig, puffer),
        SampleFormat::U16 => baue::<u16>(geraet, konfig, puffer),
        SampleFormat::U32 => baue::<u32>(geraet, konfig, puffer),
        andere => {
            return Err(format!(
                "{quelle} liefert ein unbekanntes Format ({andere})."
            ))
        }
    };
    strom.map_err(satz)
}

fn oeffne(puffer: Arc<Mutex<Vec<f32>>>) -> Result<(cpal::Stream, u32), String> {
    let geraet = crate::geraete::eingang().ok_or(KEIN_MIKROFON)?;
    let eingang = geraet.default_input_config().map_err(satz)?;
    let rate = eingang.sample_rate();
    let format = eingang.sample_format();
    let konfig = eingang.config();
    let strom = baue_format(&geraet, format, konfig, puffer, "Dieses Mikrofon")?;
    strom.play().map_err(satz)?;
    Ok((strom, rate))
}

/// The system's default input device.
pub struct SystemMikrofon;

struct SystemAufnahme {
    stopp: mpsc::Sender<()>,
    faden: thread::JoinHandle<()>,
    puffer: Arc<Mutex<Vec<f32>>>,
    rate: u32,
}

impl Mikrofon for SystemMikrofon {
    fn starte(&self) -> Result<Box<dyn Aufnahme>, String> {
        let puffer = Arc::new(Mutex::new(Vec::new()));
        let (bereit, offen) = mpsc::channel();
        let (stopp, warte) = mpsc::channel::<()>();
        // A cpal stream must stay on the thread that built it, a Tauri command moves between
        // threads. Dropping the sender (a cancelled recording) ends this thread just like a stop.
        let faden = thread::spawn({
            let puffer = Arc::clone(&puffer);
            move || match oeffne(puffer) {
                Ok((strom, rate)) => {
                    let _ = bereit.send(Ok(rate));
                    let _ = warte.recv();
                    drop(strom);
                }
                Err(e) => {
                    let _ = bereit.send(Err(e));
                }
            }
        });
        let rate = offen
            .recv()
            .map_err(|_| "Das Mikrofon ließ sich nicht öffnen.".to_string())??;
        Ok(Box::new(SystemAufnahme {
            stopp,
            faden,
            puffer,
            rate,
        }))
    }
}

impl Aufnahme for SystemAufnahme {
    fn beende(self: Box<Self>) -> Aufgenommen {
        let _ = self.stopp.send(());
        let _ = self.faden.join();
        let mono = std::mem::take(&mut *self.puffer.lock().unwrap_or_else(|e| e.into_inner()));
        Aufgenommen {
            mono,
            rate: self.rate,
        }
    }

    fn nimm(&mut self) -> Aufgenommen {
        let mono = std::mem::take(&mut *self.puffer.lock().unwrap_or_else(|e| e.into_inner()));
        Aufgenommen {
            mono,
            rate: self.rate,
        }
    }
}

/// Starts a `cpal` stream on its own thread (required by WASAPI/ALSA handles).
#[cfg(target_os = "windows")]
fn starte_cpal_mit(
    oeffner: impl FnOnce(Arc<Mutex<Vec<f32>>>) -> Result<(cpal::Stream, u32), String> + Send + 'static,
    fehler_text: &'static str,
) -> Result<Box<dyn Aufnahme>, String> {
    let puffer = Arc::new(Mutex::new(Vec::new()));
    let (bereit, offen) = mpsc::channel();
    let (stopp, warte) = mpsc::channel::<()>();
    let faden = thread::spawn({
        let puffer = Arc::clone(&puffer);
        move || match oeffner(puffer) {
            Ok((strom, rate)) => {
                let _ = bereit.send(Ok(rate));
                let _ = warte.recv();
                drop(strom);
            }
            Err(e) => {
                let _ = bereit.send(Err(e));
            }
        }
    });
    let rate = offen.recv().map_err(|_| fehler_text.to_string())??;
    Ok(Box::new(SystemAufnahme {
        stopp,
        faden,
        puffer,
        rate,
    }))
}

#[cfg(target_os = "linux")]
mod pc_ton_plattform {
    use std::io::Read;
    use std::process::{Child, Command, Stdio};
    use std::sync::mpsc;
    use std::sync::{Arc, Mutex};
    use std::thread;

    use lern_sprache::geraete::{monitor_quelle, pcm_f32le, PcTonStand};

    use crate::sprache::{Aufgenommen, Aufnahme};

    const RATE: u32 = 16_000;
    const FEHLT: &str =
        "Für PC-Ton unter Linux fehlen pactl/parec (PipeWire mit pipewire-pulse oder PulseAudio installieren).";
    const KEIN_MONITOR: &str =
        "Kein aktiver Audio-Ausgang (Monitor-Quelle) gefunden — prüfe PipeWire oder PulseAudio.";

    fn parec_da() -> bool {
        Command::new("parec")
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }

    fn monitor_finden() -> Result<String, PcTonStand> {
        let quellen = Command::new("pactl")
            .args(["list", "short", "sources"])
            .output()
            .map_err(|_| PcTonStand::nein(FEHLT))?;
        if !quellen.status.success() {
            return Err(PcTonStand::nein(KEIN_MONITOR));
        }
        let standard_sink = Command::new("pactl")
            .arg("get-default-sink")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
        let liste = String::from_utf8_lossy(&quellen.stdout);
        monitor_quelle(&liste, standard_sink.as_deref())
            .ok_or_else(|| PcTonStand::nein(KEIN_MONITOR))
    }

    pub fn stand() -> PcTonStand {
        if !parec_da() {
            return PcTonStand::nein(FEHLT);
        }
        match monitor_finden() {
            Ok(_) => PcTonStand::ja(),
            Err(nein) => nein,
        }
    }

    pub fn starte() -> Result<Box<dyn Aufnahme>, String> {
        if !parec_da() {
            return Err(FEHLT.to_string());
        }
        let geraet =
            monitor_finden().map_err(|s| s.grund.unwrap_or_else(|| KEIN_MONITOR.into()))?;
        let mut kind = Command::new("parec")
            .args([
                &format!("--device={geraet}"),
                &format!("--rate={RATE}"),
                "--channels=1",
                "--format=float32le",
                "--raw",
                "--latency-msec=100",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("PC-Ton ließ sich nicht starten: {e}"))?;
        let mut stdout = kind
            .stdout
            .take()
            .ok_or_else(|| "PC-Ton lieferte keinen Datenstrom.".to_string())?;
        let puffer = Arc::new(Mutex::new(Vec::new()));
        let (stopp, warte) = mpsc::channel::<()>();
        let faden = thread::spawn({
            let puffer = Arc::clone(&puffer);
            move || {
                let mut rest = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    if warte.try_recv().is_ok() {
                        break;
                    }
                    match stdout.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let proben = pcm_f32le(&mut rest, &buf[..n]);
                            if !proben.is_empty() {
                                super::sammle(&puffer, &proben, 1, RATE);
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
            }
        });
        Ok(Box::new(ProzessAufnahme {
            kind,
            stopp,
            faden: Some(faden),
            puffer,
        }))
    }

    struct ProzessAufnahme {
        kind: Child,
        stopp: mpsc::Sender<()>,
        faden: Option<thread::JoinHandle<()>>,
        puffer: Arc<Mutex<Vec<f32>>>,
    }

    impl ProzessAufnahme {
        fn stoppe(&mut self) {
            let _ = self.stopp.send(());
            let _ = self.kind.kill();
            let _ = self.kind.wait();
            if let Some(f) = self.faden.take() {
                let _ = f.join();
            }
        }
    }

    impl Drop for ProzessAufnahme {
        fn drop(&mut self) {
            self.stoppe();
        }
    }

    impl Aufnahme for ProzessAufnahme {
        fn beende(mut self: Box<Self>) -> Aufgenommen {
            self.stoppe();
            let mono = std::mem::take(&mut *self.puffer.lock().unwrap_or_else(|e| e.into_inner()));
            Aufgenommen { mono, rate: RATE }
        }

        fn nimm(&mut self) -> Aufgenommen {
            let mono = std::mem::take(&mut *self.puffer.lock().unwrap_or_else(|e| e.into_inner()));
            Aufgenommen { mono, rate: RATE }
        }
    }
}

#[cfg(target_os = "windows")]
mod pc_ton_plattform {
    use std::sync::{Arc, Mutex};

    use cpal::traits::{DeviceTrait, StreamTrait};
    use lern_sprache::geraete::PcTonStand;

    use crate::sprache::Aufnahme;

    const KEIN_AUSGANG: &str =
        "Es wurde kein Ausgabegerät gefunden, dessen PC-Ton aufgenommen werden kann.";

    pub fn stand() -> PcTonStand {
        let Some(geraet) = crate::geraete::ausgang() else {
            return PcTonStand::nein(KEIN_AUSGANG);
        };
        match geraet.default_output_config() {
            Ok(_) => PcTonStand::ja(),
            Err(e) => PcTonStand::nein(format!(
                "PC-Ton lässt sich auf dem Ausgabegerät nicht abgreifen ({e})."
            )),
        }
    }

    fn oeffne(puffer: Arc<Mutex<Vec<f32>>>) -> Result<(cpal::Stream, u32), String> {
        let geraet = crate::geraete::ausgang().ok_or(KEIN_AUSGANG)?;
        let ausgang = geraet
            .default_output_config()
            .map_err(|e| format!("PC-Ton ließ sich nicht öffnen: {e}"))?;
        let rate = ausgang.sample_rate();
        let format = ausgang.sample_format();
        let konfig = ausgang.config();
        // cpal turns `build_input_stream` on a WASAPI output device into loopback capture.
        let strom = super::baue_format(&geraet, format, konfig, puffer, "Dieses Ausgabegerät")
            .map_err(|e| format!("PC-Ton ließ sich nicht öffnen: {e}"))?;
        strom
            .play()
            .map_err(|e| format!("PC-Ton ließ sich nicht starten: {e}"))?;
        Ok((strom, rate))
    }

    pub fn starte() -> Result<Box<dyn Aufnahme>, String> {
        super::starte_cpal_mit(oeffne, "PC-Ton ließ sich nicht öffnen.")
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
mod pc_ton_plattform {
    use lern_sprache::geraete::PcTonStand;

    use crate::sprache::Aufnahme;

    const NICHT_UNTERSTUETZT: &str =
        "PC-Ton wird auf diesem Betriebssystem noch nicht unterstützt.";

    pub fn stand() -> PcTonStand {
        PcTonStand::nein(NICHT_UNTERSTUETZT)
    }

    pub fn starte() -> Result<Box<dyn Aufnahme>, String> {
        Err(NICHT_UNTERSTUETZT.to_string())
    }
}

/// Whether system audio ("PC-Ton") can be recorded on this machine.
pub fn pc_ton_stand() -> lern_sprache::geraete::PcTonStand {
    pc_ton_plattform::stand()
}

/// Starts recording system audio ("PC-Ton").
pub fn pc_ton_starte() -> Result<Box<dyn Aufnahme>, String> {
    pc_ton_plattform::starte()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_failure_tells_what_to_do() {
        assert_eq!(
            mikrofon_satz(ErrorKind::PermissionDenied, "x"),
            KEINE_ERLAUBNIS
        );
        // WASAPI with the privacy switch off.
        assert_eq!(
            mikrofon_satz(ErrorKind::BackendError, "Zugriff verweigert (0x80070005)"),
            KEINE_ERLAUBNIS
        );
        assert_eq!(mikrofon_satz(ErrorKind::DeviceBusy, "x"), BELEGT);
        assert_eq!(
            mikrofon_satz(ErrorKind::DeviceNotAvailable, "x"),
            KEIN_MIKROFON
        );
        assert!(mikrofon_satz(ErrorKind::Other, "seltsam").contains("seltsam"));
    }

    #[test]
    fn the_peak_of_what_arrives_waits_until_it_is_read() {
        let puffer = Mutex::new(Vec::new());
        sammle(&puffer, &[0.25, -0.1], 1, 16_000);
        // Other tests write to the same peak, so at least what this one delivered (sqrt of 0.25).
        assert!(spitze_lesen() >= 0.5);
    }

    #[test]
    fn samples_arrive_as_mono_and_stop_at_the_limit() {
        let puffer = Mutex::new(Vec::new());
        sammle(&puffer, &[1.0, 0.0, 0.0, 1.0], 2, 16_000);
        assert_eq!(*puffer.lock().unwrap(), vec![0.5, 0.5]);

        let voll = MAX_SEKUNDEN as usize * 10;
        let puffer = Mutex::new(vec![0.0; voll - 1]);
        sammle(&puffer, &[0.1, 0.2, 0.3], 1, 10);
        let puffer = puffer.into_inner().unwrap();
        assert_eq!(puffer.len(), voll);
        assert_eq!(puffer[voll - 1], 0.1);
    }
}
