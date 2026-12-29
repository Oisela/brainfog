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

#[cfg(any(target_os = "windows", test))]
const KEIN_AUSGANG: &str =
    "Es wurde kein Ausgabegerät gefunden, dessen PC-Ton aufgenommen werden kann.";
#[cfg(any(target_os = "windows", test))]
const PC_TON_BELEGT: &str =
    "Das Ausgabegerät ist gerade belegt. Beende die andere Aufnahme und versuch es noch einmal.";
#[cfg(any(target_os = "windows", test))]
const PC_TON_KEINE_ERLAUBNIS: &str =
    "Die App darf den PC-Ton nicht abgreifen. Prüfe die Audio-Berechtigungen in den Systemeinstellungen.";

/// One sentence that says what to do when system audio fails. Never mentions the microphone.
#[cfg(any(target_os = "windows", test))]
pub fn pc_ton_satz(art: ErrorKind, text: &str) -> String {
    match art {
        ErrorKind::PermissionDenied => PC_TON_KEINE_ERLAUBNIS.to_string(),
        _ if text.contains("0x80070005") => PC_TON_KEINE_ERLAUBNIS.to_string(),
        ErrorKind::DeviceBusy => PC_TON_BELEGT.to_string(),
        ErrorKind::DeviceNotAvailable | ErrorKind::HostUnavailable => KEIN_AUSGANG.to_string(),
        _ => format!("PC-Ton ließ sich nicht öffnen: {text}"),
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
    if rate == 0 || proben.is_empty() {
        return;
    }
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

fn log_mikro_fehler(e: cpal::Error) {
    use std::io::Write;
    let _ = writeln!(std::io::stderr(), "Mikrofon: {e}");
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
        // Never use `eprintln!` inside a cpal callback: a write failure would panic and abort.
        log_mikro_fehler,
        None,
    )
}

fn baue_format(
    geraet: &cpal::Device,
    format: SampleFormat,
    konfig: cpal::StreamConfig,
    puffer: Arc<Mutex<Vec<f32>>>,
    quelle: &str,
    fehler_satz: fn(ErrorKind, &str) -> String,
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
    strom.map_err(|e| fehler_satz(e.kind(), &e.to_string()))
}

fn oeffne(puffer: Arc<Mutex<Vec<f32>>>) -> Result<(cpal::Stream, u32), String> {
    let geraet = crate::geraete::eingang().ok_or(KEIN_MIKROFON)?;
    let eingang = geraet.default_input_config().map_err(satz)?;
    let rate = eingang.sample_rate();
    let format = eingang.sample_format();
    let konfig = eingang.config();
    let strom = baue_format(
        &geraet,
        format,
        konfig,
        puffer,
        "Dieses Mikrofon",
        mikrofon_satz,
    )?;
    strom.play().map_err(satz)?;
    Ok((strom, rate))
}

/// The system's default input device.
pub struct SystemMikrofon;

struct SystemAufnahme {
    stopp: Option<mpsc::Sender<()>>,
    faden: Option<thread::JoinHandle<()>>,
    puffer: Arc<Mutex<Vec<f32>>>,
    rate: u32,
}

impl SystemAufnahme {
    fn stoppe(&mut self) {
        if let Some(stopp) = self.stopp.take() {
            let _ = stopp.send(());
        }
        if let Some(faden) = self.faden.take() {
            let _ = faden.join();
        }
    }
}

impl Drop for SystemAufnahme {
    fn drop(&mut self) {
        self.stoppe();
    }
}

impl Mikrofon for SystemMikrofon {
    fn starte(&self) -> Result<Box<dyn Aufnahme>, String> {
        starte_cpal_mit(oeffne, "Das Mikrofon ließ sich nicht öffnen.")
    }
}

impl Aufnahme for SystemAufnahme {
    fn beende(mut self: Box<Self>) -> Aufgenommen {
        self.stoppe();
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
fn starte_cpal_mit(
    oeffner: impl FnOnce(Arc<Mutex<Vec<f32>>>) -> Result<(cpal::Stream, u32), String> + Send + 'static,
    fehler_text: &'static str,
) -> Result<Box<dyn Aufnahme>, String> {
    let puffer = Arc::new(Mutex::new(Vec::new()));
    let (bereit, offen) = mpsc::channel();
    let (stopp, warte) = mpsc::channel::<()>();
    // A cpal stream must stay on the thread that built it, a Tauri command moves between
    // threads. Dropping the sender (a cancelled recording) ends this thread just like a stop.
    let faden = thread::Builder::new()
        .name("mikrofon-cpal".into())
        .stack_size(crate::TOKIO_STACK_BYTES)
        .spawn({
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
        })
        .map_err(|_| fehler_text.to_string())?;
    let rate = match offen.recv() {
        Ok(Ok(rate)) => rate,
        Ok(Err(e)) => {
            let _ = faden.join();
            return Err(e);
        }
        Err(_) => {
            let _ = faden.join();
            return Err(fehler_text.to_string());
        }
    };
    Ok(Box::new(SystemAufnahme {
        stopp: Some(stopp),
        faden: Some(faden),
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
    use std::time::Duration;

    use lern_sprache::geraete::{monitor_quelle, pcm_f32le, PcTonStand};

    use crate::sprache::{Aufgenommen, Aufnahme};

    const RATE: u32 = 16_000;
    const START_PRUEFUNG: Duration = Duration::from_millis(100);
    const STDERR_GRENZE: usize = 512;
    const FEHLT: &str =
        "Für PC-Ton unter Linux fehlen pactl/parec (PipeWire mit pipewire-pulse oder PulseAudio installieren).";
    const KEIN_MONITOR: &str =
        "Kein aktiver Audio-Ausgang (Monitor-Quelle) gefunden — prüfe PipeWire oder PulseAudio.";

    fn beende_kind(kind: &mut Child) {
        let _ = kind.kill();
        let _ = kind.wait();
    }

    fn lese_stderr(mut stderr: impl Read, ziel: Arc<Mutex<String>>) {
        let mut buf = [0u8; 256];
        let mut roh = Vec::new();
        loop {
            match stderr.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let frei = STDERR_GRENZE.saturating_sub(roh.len());
                    if frei > 0 {
                        roh.extend_from_slice(&buf[..n.min(frei)]);
                        let text = String::from_utf8_lossy(&roh).trim().to_string();
                        *ziel.lock().unwrap_or_else(|e| e.into_inner()) = text;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
    }

    fn start_fehler(status: std::process::ExitStatus, stderr: &str) -> String {
        if stderr.is_empty() {
            format!("PC-Ton wurde direkt nach dem Start beendet ({status}).")
        } else {
            format!("PC-Ton ließ sich nicht starten: {stderr}")
        }
    }

    fn abbruch_fehler(stderr: &str) -> String {
        if stderr.is_empty() {
            "PC-Ton wurde unerwartet beendet.".to_string()
        } else {
            format!("PC-Ton wurde unerwartet beendet: {stderr}")
        }
    }

    /// Builds a host subprocess command without AppImage library overrides.
    fn host_cmd(programm: &str) -> Command {
        let mut cmd = Command::new(programm);
        lern_core::sync::ohne_konsole(&mut cmd);
        cmd
    }

    fn parec_da() -> bool {
        host_cmd("parec")
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }

    fn monitor_finden() -> Result<String, PcTonStand> {
        let quellen = host_cmd("pactl")
            .args(["list", "short", "sources"])
            .output()
            .map_err(|_| PcTonStand::nein(FEHLT))?;
        if !quellen.status.success() {
            return Err(PcTonStand::nein(KEIN_MONITOR));
        }
        let standard_sink = host_cmd("pactl")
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
        let mut cmd = host_cmd("parec");
        cmd.args([
            &format!("--device={geraet}"),
            &format!("--rate={RATE}"),
            "--channels=1",
            "--format=float32le",
            "--raw",
            "--latency-msec=100",
        ]);
        starte_befehl(cmd)
    }

    fn starte_befehl(mut cmd: Command) -> Result<Box<dyn Aufnahme>, String> {
        let mut kind = cmd
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("PC-Ton ließ sich nicht starten: {e}"))?;
        let Some(mut stdout) = kind.stdout.take() else {
            beende_kind(&mut kind);
            return Err("PC-Ton lieferte keinen Datenstrom.".to_string());
        };
        let Some(stderr) = kind.stderr.take() else {
            beende_kind(&mut kind);
            return Err("PC-Ton lieferte keinen Fehlerstrom.".to_string());
        };
        let stderr_puffer = Arc::new(Mutex::new(String::new()));
        let stderr_faden = thread::spawn({
            let stderr_puffer = Arc::clone(&stderr_puffer);
            move || lese_stderr(stderr, stderr_puffer)
        });
        let puffer = Arc::new(Mutex::new(Vec::new()));
        let abbruch = Arc::new(Mutex::new(None));
        let (stopp, warte) = mpsc::channel::<()>();
        let faden = thread::spawn({
            let puffer = Arc::clone(&puffer);
            let abbruch = Arc::clone(&abbruch);
            let stderr_puffer = Arc::clone(&stderr_puffer);
            move || {
                let mut rest = Vec::new();
                let mut buf = [0u8; 4096];
                let mut grund = None;
                loop {
                    if warte.try_recv().is_ok() {
                        break;
                    }
                    match stdout.read(&mut buf) {
                        Ok(0) => {
                            if warte.try_recv().is_err() {
                                // Give stderr a brief moment to flush the exit reason.
                                thread::sleep(Duration::from_millis(20));
                                let text = stderr_puffer
                                    .lock()
                                    .unwrap_or_else(|e| e.into_inner())
                                    .clone();
                                grund = Some(abbruch_fehler(&text));
                            }
                            break;
                        }
                        Ok(n) => {
                            let proben = pcm_f32le(&mut rest, &buf[..n]);
                            if !proben.is_empty() {
                                super::sammle(&puffer, &proben, 1, RATE);
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(e) => {
                            if warte.try_recv().is_err() {
                                grund = Some(format!("PC-Ton-Lesefehler: {e}"));
                            }
                            break;
                        }
                    }
                }
                if let Some(g) = grund {
                    *abbruch.lock().unwrap_or_else(|e| e.into_inner()) = Some(g);
                }
            }
        });
        thread::sleep(START_PRUEFUNG);
        match kind.try_wait() {
            Ok(None) => Ok(Box::new(ProzessAufnahme {
                kind,
                stopp,
                faden: Some(faden),
                stderr_faden: Some(stderr_faden),
                puffer,
                abbruch,
            })),
            Ok(Some(status)) => {
                let _ = stopp.send(());
                let _ = faden.join();
                let _ = stderr_faden.join();
                let text = stderr_puffer
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone();
                Err(start_fehler(status, &text))
            }
            Err(e) => {
                let _ = stopp.send(());
                beende_kind(&mut kind);
                let _ = faden.join();
                let _ = stderr_faden.join();
                Err(format!("PC-Ton ließ sich nicht prüfen: {e}"))
            }
        }
    }

    struct ProzessAufnahme {
        kind: Child,
        stopp: mpsc::Sender<()>,
        faden: Option<thread::JoinHandle<()>>,
        stderr_faden: Option<thread::JoinHandle<()>>,
        puffer: Arc<Mutex<Vec<f32>>>,
        abbruch: Arc<Mutex<Option<String>>>,
    }

    impl ProzessAufnahme {
        fn stoppe(&mut self) {
            let _ = self.stopp.send(());
            beende_kind(&mut self.kind);
            if let Some(f) = self.faden.take() {
                let _ = f.join();
            }
            if let Some(f) = self.stderr_faden.take() {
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

        fn fehler(&self) -> Option<String> {
            self.abbruch
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone()
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn sofortiger_abbruch_meldet_stderr() {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", "echo geraet weg >&2; exit 1"]);
            let err = match starte_befehl(cmd) {
                Ok(_) => panic!("sofortiges Ende muss fehlschlagen"),
                Err(e) => e,
            };
            assert!(err.contains("geraet weg"), "unerwarteter Fehler: {err}");
        }

        #[test]
        fn eof_waehrend_aufnahme_wird_als_fehler_gemeldet() {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", "sleep 0.2; echo daemon weg >&2; exit 1"]);
            let aufnahme = starte_befehl(cmd).unwrap();
            assert!(aufnahme.fehler().is_none());
            let mut grund = None;
            for _ in 0..40 {
                if let Some(g) = aufnahme.fehler() {
                    grund = Some(g);
                    break;
                }
                thread::sleep(Duration::from_millis(25));
            }
            let grund = grund.expect("EOF muss als Fehler gemeldet werden");
            assert!(
                grund.contains("daemon weg"),
                "unerwarteter Abbruchgrund: {grund}"
            );
        }

        #[test]
        fn host_cmd_setzt_programm_und_wendet_ohne_konsole_an() {
            let cmd = host_cmd("parec");
            let mut erwartet = Command::new("parec");
            lern_core::sync::ohne_konsole(&mut erwartet);

            assert_eq!(cmd.get_program(), "parec");
            assert_eq!(cmd.get_args().count(), 0);
            let envs = |c: &Command| -> Vec<_> {
                c.get_envs()
                    .map(|(k, v)| (k.to_os_string(), v.map(std::ffi::OsStr::to_os_string)))
                    .collect()
            };
            assert_eq!(envs(&cmd), envs(&erwartet));
        }
    }
}

#[cfg(target_os = "windows")]
mod pc_ton_plattform {
    use std::sync::{Arc, Mutex};

    use cpal::traits::{DeviceTrait, StreamTrait};
    use lern_sprache::geraete::PcTonStand;

    use crate::sprache::Aufnahme;

    pub fn stand() -> PcTonStand {
        let Some(geraet) = crate::geraete::ausgang() else {
            return PcTonStand::nein(super::KEIN_AUSGANG);
        };
        match geraet.default_output_config() {
            Ok(_) => PcTonStand::ja(),
            Err(e) => PcTonStand::nein(format!(
                "PC-Ton lässt sich auf dem Ausgabegerät nicht abgreifen ({e})."
            )),
        }
    }

    fn oeffne(puffer: Arc<Mutex<Vec<f32>>>) -> Result<(cpal::Stream, u32), String> {
        let geraet = crate::geraete::ausgang().ok_or(super::KEIN_AUSGANG)?;
        let ausgang = geraet
            .default_output_config()
            .map_err(|e| super::pc_ton_satz(e.kind(), &e.to_string()))?;
        let rate = ausgang.sample_rate();
        let format = ausgang.sample_format();
        let konfig = ausgang.config();
        // cpal turns `build_input_stream` on a WASAPI output device into loopback capture.
        let strom = super::baue_format(
            &geraet,
            format,
            konfig,
            puffer,
            "Dieses Ausgabegerät",
            super::pc_ton_satz,
        )?;
        strom
            .play()
            .map_err(|e| super::pc_ton_satz(e.kind(), &e.to_string()))?;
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
    fn pc_ton_errors_never_mention_microphone_or_repeat_prefix() {
        for (art, text, erwartet) in [
            (ErrorKind::PermissionDenied, "x", PC_TON_KEINE_ERLAUBNIS),
            (
                ErrorKind::BackendError,
                "Zugriff verweigert (0x80070005)",
                PC_TON_KEINE_ERLAUBNIS,
            ),
            (ErrorKind::DeviceBusy, "x", PC_TON_BELEGT),
            (ErrorKind::DeviceNotAvailable, "x", KEIN_AUSGANG),
            (ErrorKind::HostUnavailable, "x", KEIN_AUSGANG),
        ] {
            let s = pc_ton_satz(art, text);
            assert_eq!(s, erwartet);
            assert!(!s.to_lowercase().contains("mikrofon"), "{s}");
        }
        let s = pc_ton_satz(ErrorKind::Other, "seltsam");
        assert_eq!(s, "PC-Ton ließ sich nicht öffnen: seltsam");
        assert!(!s.to_lowercase().contains("mikrofon"), "{s}");
    }

    #[test]
    fn sammle_ignores_zero_rate_and_empty_samples_without_panicking() {
        let puffer = Mutex::new(Vec::new());
        sammle(&puffer, &[], 1, 16_000);
        sammle(&puffer, &[0.5, -0.5], 2, 0);
        assert!(puffer.lock().unwrap().is_empty());
    }

    #[test]
    fn dropping_system_aufnahme_waits_for_worker_thread_to_finish() {
        let fertig = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let fertig_faden = Arc::clone(&fertig);
        let (stopp, warte) = mpsc::channel::<()>();
        let faden = thread::spawn(move || {
            let _ = warte.recv();
            thread::sleep(std::time::Duration::from_millis(60));
            fertig_faden.store(true, Ordering::SeqCst);
        });
        let aufnahme = SystemAufnahme {
            stopp: Some(stopp),
            faden: Some(faden),
            puffer: Arc::new(Mutex::new(Vec::new())),
            rate: 16_000,
        };
        drop(aufnahme);
        assert!(
            fertig.load(Ordering::SeqCst),
            "Drop must join the audio thread before returning so WASAPI handles do not overlap"
        );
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
