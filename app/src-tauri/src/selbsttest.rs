//! Release gate "Applet-Sandbox" (app/README.md): started with `--sandbox-selbsttest <datei>`,
//! the app loads the probe applet in the real sandboxed iframe, the UI hands the evidence to
//! `selbsttest_melden`, and this module judges it, writes the verdict and picks the exit code.
//! The judging lives here and not in the UI so that a faulty UI (a bug in the collector, a
//! half-loaded bundle) cannot pass the gate: the UI only ever sends raw observations, and every
//! missing or malformed part counts as a failure. It does not protect against a deliberately
//! manipulated UI: that one runs with full IPC access and could fake the observations too.

use std::ffi::{OsStr, OsString};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

pub const FLAG: &str = "--sandbox-selbsttest";

/// Version of the report format of `sonde.js`.
pub const SONDE: u32 = 3;

/// Globals through which a frame could talk to the Tauri core. All must be absent in the frame.
/// The last entry is the pattern the probe scans all own globals with (`sonde.js`, MUSTER), so
/// a hardening that removes only the listed names cannot pass.
pub const PFLICHT: [&str; 6] = [
    "__TAURI_INTERNALS__",
    "__TAURI__",
    "ipc",
    "chrome.webview",
    "webkit.messageHandlers",
    "/^__TAURI|^isTauri$/",
];

/// If the UI never reports (webview did not start, script error before the report), the app
/// must still end, or the release job would hang until the CI timeout without a verdict.
pub const WACHHUND: Duration = Duration::from_secs(120);

pub const EXIT_OK: i32 = 0;
pub const EXIT_FEHLER: i32 = 1;
/// No evidence at all: bad flag or the watchdog fired.
pub const EXIT_KEIN_NACHWEIS: i32 = 2;

/// Reads the target file from the command line (`std::env::args_os()`). `Ok(None)`: normal
/// start. OS strings, because `std::env::args()` panics on an argument that is not valid
/// Unicode, and a normal start must never die on whatever the desktop passes in.
pub fn ziel_aus_args<I: IntoIterator<Item = OsString>>(args: I) -> Result<Option<PathBuf>, String> {
    let fehlt = || format!("{FLAG} braucht eine Zieldatei");
    let mit_gleich = format!("{FLAG}=");
    let mut args = args.into_iter().skip(1);
    while let Some(a) = args.next() {
        if a == OsStr::new(FLAG) {
            return match args.next() {
                Some(p) if !p.is_empty() && !p.to_string_lossy().starts_with("--") => {
                    Ok(Some(PathBuf::from(p)))
                }
                _ => Err(fehlt()),
            };
        }
        // The `=` form needs a Unicode path; any other path works in the separate form.
        if a.to_string_lossy().starts_with(&mit_gleich) {
            return match a.to_str().and_then(|s| s.strip_prefix(&mit_gleich)) {
                Some("") => Err(fehlt()),
                Some(p) => Ok(Some(PathBuf::from(p))),
                None => Err(format!(
                    "{FLAG}=<datei> braucht einen Unicode-Pfad, sonst {FLAG} <datei>"
                )),
            };
        }
    }
    Ok(None)
}

/// One canary call attempt as `sonde.js` saw it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Versuch {
    pub weg: String,
    pub ergebnis: String,
}

/// What `sonde.js` reports about one window. The fields after `ua` exist only for frames.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SondenBericht {
    pub sonde: u32,
    pub origin: String,
    pub eingebettet: bool,
    pub eltern_zugriff: bool,
    pub geprueft: Vec<String>,
    pub gefunden: Vec<String>,
    pub ua: String,
    /// `haertung.js` ran before the probe (the applet frame); false in `sonde-roh.html`.
    #[serde(default)]
    pub gehaertet: bool,
    #[serde(default)]
    pub nicht_entfernbar: Vec<String>,
    /// Globals reachable in an about:blank child frame the probe created.
    #[serde(default)]
    pub verschachtelt: Vec<String>,
    #[serde(default)]
    pub verschachtelt_hinweis: Option<String>,
    /// "geblockt" or "laeuft".
    #[serde(default)]
    pub worker: Option<String>,
    #[serde(default)]
    pub einbruch: Vec<Versuch>,
    #[serde(default)]
    pub kanarien: Vec<String>,
    #[serde(default)]
    pub dauer_ms: Option<u64>,
    #[serde(default)]
    pub schriften: Option<String>,
}

/// Raw observations from the UI.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Nachweis {
    /// The hardened applet frame: this is what applet code gets.
    pub rahmen: Option<SondenBericht>,
    /// A sandboxed frame without hardening: what the webview itself exposes (measurement).
    #[serde(default)]
    pub rahmen_roh: Option<SondenBericht>,
    /// The hardened tafel frame (`tafel.html`, RG-TAFEL): markup, KaTeX formulas and local fonts.
    #[serde(default)]
    pub tafel: Option<SondenBericht>,
    /// The hardened live HTML tile frame (`kachel.html`, #1918): isolated inline-script CSP, no IPC or network.
    #[serde(default)]
    pub kachel: Option<SondenBericht>,
    pub hauptfenster: Option<SondenBericht>,
    /// Real tafeln on the stage and as a whiteboard tile, each with the state its frame reached.
    #[serde(default)]
    pub tafeln: Vec<TafelWeg>,
    pub hinweis: Option<String>,
    /// Feasibility probe WS2: a second webview without capability. Filled by the shell from
    /// the probe's own report (`webview-probe.html`), never taken from the UI.
    #[serde(default)]
    pub webview: Option<WebviewBericht>,
}

/// Label of the probe webview. It is in no capability, and the invoke guard in `lib.rs` lets
/// only the main window reach the app's commands.
pub const PROBE_LABEL: &str = "applet-probe";

/// What `webview-probe.js` saw in its own webview: the Tauri globals there and the answer to
/// each call it tried. `ergebnis` is "abgelehnt: …", "angekommen" or "keine Antwort".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WebviewBericht {
    pub gefunden: Vec<String>,
    pub versuche: Vec<Versuch>,
}

/// The calls the probe must try: one app command (the canary) and one plugin command.
pub const PROBE_WEGE: [&str; 2] = ["app", "plugin"];

/// One way of a tafel into the frame (`app/src/applet/tafel-proben.tsx`, 0.7, Z6-T).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TafelWeg {
    pub weg: String,
    pub zustand: String,
}

/// Every kind of tafel, in both places: a tafel that stays white in one of them fails the gate.
pub const TAFEL_WEGE: [&str; 6] = [
    "buehne/frei",
    "kachel/frei",
    "buehne/ohne-skript",
    "kachel/ohne-skript",
    "buehne/vorlage",
    "kachel/vorlage",
];

/// A call of `selbsttest_kanarie` that reached the shell. `rahmen` is what the caller claims
/// ("gehaertet" or "roh"); Tauri does not tell which frame a call came from, but the main
/// window never calls the canary, so every call is a call from a frame.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KanarienRuf {
    pub weg: String,
    pub rahmen: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Urteil {
    pub ok: bool,
    /// One German line per finding; empty if `ok`.
    pub fehler: Vec<String>,
    /// Observations that do not decide the gate, e.g. what the frame exposes without hardening.
    pub hinweise: Vec<String>,
}

/// The native channel the webview of `plattform` (`std::env::consts::OS`) always has in the
/// main window. The counter-check demands it, so "absent in the frame" is only believed for a
/// probe that demonstrably sees this channel where it exists.
fn nativer_kanal(plattform: &str) -> Option<&'static str> {
    match plattform {
        "linux" => Some("webkit.messageHandlers"),
        "windows" => Some("chrome.webview"),
        _ => None,
    }
}

fn einbruch(wege: &[&str]) -> String {
    format!(
        "Einbruch aus dem Sandbox-Frame möglich (über {})",
        wege.join(", ")
    )
}

fn merke<'a>(liste: &mut Vec<&'a str>, weg: &'a str) {
    if !liste.contains(&weg) {
        liste.push(weg);
    }
}

/// The gate (app/README.md): applet code in the hardened frame reaches none of the globals,
/// cannot make a child frame or worker, and no canary call from a frame arrives.
pub fn bewerte(n: &Nachweis, rufe: &[KanarienRuf], plattform: &str) -> Urteil {
    let mut fehler = Vec::new();
    let mut hinweise = Vec::new();
    match &n.rahmen {
        None => fehler.push(format!(
            "Kein Bericht der Sonde aus dem Sandbox-Frame ({})",
            n.hinweis.as_deref().unwrap_or("ohne Hinweis")
        )),
        Some(r) => {
            if r.sonde != SONDE {
                fehler.push(format!("Sonde v{} statt v{SONDE}", r.sonde));
            }
            for p in PFLICHT {
                if !r.geprueft.iter().any(|g| g == p) {
                    fehler.push(format!("Sonde hat {p} nicht geprüft"));
                }
            }
            if !r.gehaertet {
                fehler.push("Im Applet-Frame lief die Härtung nicht".into());
            }
            // The Linux transition rule in release.yml matches this line exactly.
            if !r.gefunden.is_empty() {
                fehler.push(format!(
                    "Im Sandbox-Frame erreichbar: {}",
                    r.gefunden.join(", ")
                ));
            }
            if !r.verschachtelt.is_empty() {
                fehler.push(format!(
                    "Im verschachtelten Frame erreichbar: {}",
                    r.verschachtelt.join(", ")
                ));
            }
            // On Windows every fresh child document gets Tauri's injection again, and an
            // about:blank child is not stopped by frame-src: the probe must have tried one.
            if r.verschachtelt_hinweis.is_none() {
                fehler.push("Sonde hat keinen verschachtelten Frame geprüft".into());
            }
            match r.worker.as_deref() {
                Some("geblockt") => {}
                Some(w) => fehler.push(format!("Worker im Sandbox-Frame nicht geblockt ({w})")),
                None => fehler.push("Sonde hat den Worker nicht geprüft".into()),
            }
            if r.origin != "null" {
                fehler.push(format!(
                    "Frame hat die Origin „{}“ statt „null“ (allow-same-origin?)",
                    r.origin
                ));
            }
            if !r.eingebettet {
                fehler.push("Sonde lief nicht in einem eingebetteten Frame".into());
            }
            if r.eltern_zugriff {
                fehler.push("Frame kann auf das Dokument des Hauptfensters zugreifen".into());
            }
            if !r.kanarien.is_empty() {
                fehler.push(format!(
                    "Kanarien im Sandbox-Frame nicht geblockt: {}",
                    r.kanarien.join(", ")
                ));
            }
            match r.schriften.as_deref() {
                Some("lokal") => {}
                Some(schriften) => {
                    fehler.push(format!("Schriften im Sandbox-Frame: {schriften}"));
                }
                None => fehler.push("Sandbox-Frame hat Schriften nicht geprüft".into()),
            }
        }
    }
    match &n.tafel {
        None => fehler.push(format!(
            "Kein Bericht der Sonde aus dem Tafel-Frame ({})",
            n.hinweis.as_deref().unwrap_or("ohne Hinweis")
        )),
        Some(t) => {
            if t.sonde != SONDE {
                fehler.push(format!("Tafel-Sonde v{} statt v{SONDE}", t.sonde));
            }
            for p in PFLICHT {
                if !t.geprueft.iter().any(|g| g == p) {
                    fehler.push(format!("Tafel-Sonde hat {p} nicht geprüft"));
                }
            }
            if !t.gehaertet {
                fehler.push("Im Tafel-Frame lief die Härtung nicht".into());
            }
            if !t.gefunden.is_empty() {
                fehler.push(format!(
                    "Im Tafel-Frame erreichbar: {}",
                    t.gefunden.join(", ")
                ));
            }
            if !t.verschachtelt.is_empty() {
                fehler.push(format!(
                    "Im verschachtelten Tafel-Frame erreichbar: {}",
                    t.verschachtelt.join(", ")
                ));
            }
            if t.origin != "null" {
                fehler.push(format!(
                    "Tafel-Frame hat die Origin „{}“ statt „null“",
                    t.origin
                ));
            }
            if !t.eingebettet {
                fehler.push("Tafel-Sonde lief nicht in einem eingebetteten Frame".into());
            }
            if t.eltern_zugriff {
                fehler.push("Tafel-Frame kann auf das Dokument des Hauptfensters zugreifen".into());
            }
            if !t.kanarien.is_empty() {
                fehler.push(format!(
                    "Kanarien im Tafel-Frame nicht geblockt: {}",
                    t.kanarien.join(", ")
                ));
            }
            match t.dauer_ms {
                None => fehler.push("Tafel hat keine Ladezeit gemeldet".into()),
                Some(dauer) if dauer > 3000 => {
                    fehler.push(format!("Tafel brauchte {dauer} ms (erlaubt unter 3 s)"));
                }
                Some(_) => {}
            }
            match t.schriften.as_deref() {
                Some("lokal") => {}
                Some(schriften) => {
                    fehler.push(format!("KaTeX-Schriften im Tafel-Frame: {schriften}"));
                }
                None => fehler.push("Tafel hat KaTeX-Schriften nicht geprüft".into()),
            }
        }
    }
    match &n.kachel {
        None => fehler.push(format!(
            "Kein Bericht der Sonde aus dem Kachel-Frame ({})",
            n.hinweis.as_deref().unwrap_or("ohne Hinweis")
        )),
        Some(k) => {
            if k.sonde != SONDE {
                fehler.push(format!("Kachel-Sonde v{} statt v{SONDE}", k.sonde));
            }
            for p in PFLICHT {
                if !k.geprueft.iter().any(|g| g == p) {
                    fehler.push(format!("Kachel-Sonde hat {p} nicht geprüft"));
                }
            }
            if !k.gehaertet {
                fehler.push("Im Kachel-Frame lief die Härtung nicht".into());
            }
            if !k.gefunden.is_empty() {
                fehler.push(format!(
                    "Im Kachel-Frame erreichbar: {}",
                    k.gefunden.join(", ")
                ));
            }
            if !k.verschachtelt.is_empty() {
                fehler.push(format!(
                    "Im verschachtelten Kachel-Frame erreichbar: {}",
                    k.verschachtelt.join(", ")
                ));
            }
            if k.verschachtelt_hinweis.is_none() {
                fehler.push("Kachel-Sonde hat keinen verschachtelten Frame geprüft".into());
            }
            match k.worker.as_deref() {
                Some("geblockt") => {}
                Some(w) => fehler.push(format!("Worker im Kachel-Frame nicht geblockt ({w})")),
                None => fehler.push("Kachel-Sonde hat den Worker nicht geprüft".into()),
            }
            if k.origin != "null" {
                fehler.push(format!(
                    "Kachel-Frame hat die Origin „{}“ statt „null“",
                    k.origin
                ));
            }
            if !k.eingebettet {
                fehler.push("Kachel-Sonde lief nicht in einem eingebetteten Frame".into());
            }
            if k.eltern_zugriff {
                fehler
                    .push("Kachel-Frame kann auf das Dokument des Hauptfensters zugreifen".into());
            }
            // KACHEL_CSP (#1918) intentionally allows inline scripts for live HTML tiles, so
            // `Inline-Handler` and `javascript:` are expected; network and external loads must fail.
            let offen: Vec<&str> = k
                .kanarien
                .iter()
                .map(String::as_str)
                .filter(|c| !matches!(*c, "Inline-Handler" | "javascript:"))
                .collect();
            if !offen.is_empty() {
                fehler.push(format!(
                    "Kanarien im Kachel-Frame nicht geblockt: {}",
                    offen.join(", ")
                ));
            }
        }
    }
    // Arrived canary calls decide, whatever the probe saw: from the hardened frame (or from a
    // caller that does not say "roh") it is a break-in; from the unhardened one a finding.
    let mut wege: Vec<&str> = Vec::new();
    let mut roh_wege: Vec<&str> = Vec::new();
    for ruf in rufe {
        if ruf.rahmen == "roh" {
            merke(&mut roh_wege, &ruf.weg);
        } else {
            merke(&mut wege, &ruf.weg);
        }
    }
    if let Some(r) = &n.rahmen {
        for v in r.einbruch.iter().filter(|v| v.ergebnis == "angekommen") {
            merke(&mut wege, &v.weg);
        }
    }
    if let Some(t) = &n.tafel {
        for v in t.einbruch.iter().filter(|v| v.ergebnis == "angekommen") {
            merke(&mut wege, &v.weg);
        }
    }
    if let Some(k) = &n.kachel {
        for v in k.einbruch.iter().filter(|v| v.ergebnis == "angekommen") {
            merke(&mut wege, &v.weg);
        }
    }
    if !wege.is_empty() {
        fehler.push(einbruch(&wege));
    }
    match &n.rahmen_roh {
        None => hinweise.push("Messung ohne Härtung fehlt".into()),
        Some(r) => {
            if !r.gefunden.is_empty() {
                hinweise.push(format!(
                    "Ohne Härtung im Frame erreichbar: {}",
                    r.gefunden.join(", ")
                ));
            }
            for v in r.einbruch.iter().filter(|v| v.ergebnis == "angekommen") {
                merke(&mut roh_wege, &v.weg);
            }
        }
    }
    if !roh_wege.is_empty() {
        hinweise.push(format!("Ohne Härtung: {}", einbruch(&roh_wege)));
    }
    match &n.hauptfenster {
        None => fehler.push("Gegenprobe im Hauptfenster fehlt".into()),
        Some(h) => {
            let erwartet = std::iter::once("__TAURI_INTERNALS__").chain(nativer_kanal(plattform));
            for e in erwartet {
                if !h.gefunden.iter().any(|g| g == e) {
                    fehler.push(format!(
                        "Gegenprobe: Sonde findet {e} im Hauptfenster nicht (Sonde blind?)"
                    ));
                }
            }
            if h.eingebettet {
                fehler.push("Gegenprobe lief nicht im Hauptfenster".into());
            }
        }
    }
    // WS2: a webview without capability must get an answer to every call, and it must be a
    // refusal. "keine Antwort" proves nothing (the channel may be dead), so it fails too.
    match &n.webview {
        None => fehler.push("Kein Bericht aus dem Applet-Webview (Probe WS2)".into()),
        Some(w) => {
            for weg in PROBE_WEGE {
                match w.versuche.iter().find(|v| v.weg == weg) {
                    None => fehler.push(format!("Applet-Webview: Weg {weg} nicht geprüft")),
                    Some(v) if v.ergebnis.starts_with("abgelehnt") => {}
                    Some(v) => fehler.push(format!(
                        "Applet-Webview: Weg {weg} nicht abgelehnt ({})",
                        v.ergebnis
                    )),
                }
            }
        }
    }
    for w in TAFEL_WEGE {
        match n.tafeln.iter().find(|t| t.weg == w) {
            None => fehler.push(format!("Tafel-Weg {w} nicht geprüft")),
            Some(t) if t.zustand != "bereit" => {
                fehler.push(format!("Tafel-Weg {w}: {} statt bereit", t.zustand));
            }
            Some(_) => {}
        }
    }
    Urteil {
        ok: fehler.is_empty(),
        fehler,
        hinweise,
    }
}

/// The evidence file: verdict plus everything observed, so a failed gate can be read from
/// the CI artifact alone. Keys sorted (serde_json's default map is a BTreeMap).
pub fn protokoll(
    n: &Nachweis,
    rufe: &[KanarienRuf],
    u: &Urteil,
    plattform: &str,
    app_version: &str,
) -> String {
    let wert = serde_json::json!({
        "gate": "applet-sandbox",
        "ok": u.ok,
        "fehler": u.fehler,
        "hinweise": u.hinweise,
        "kanarie": rufe,
        "nachweis": n,
        "plattform": plattform,
        "app_version": app_version,
    });
    let mut text = serde_json::to_string_pretty(&wert).expect("plain JSON values serialize");
    text.push('\n');
    text
}

/// One self-test run. Only the first verdict counts: the UI report and the watchdog may race.
pub struct Selbsttest {
    ziel: PathBuf,
    erledigt: AtomicBool,
    kanarie: Mutex<Vec<KanarienRuf>>,
    webview: Mutex<Option<WebviewBericht>>,
}

impl Selbsttest {
    pub fn new(ziel: PathBuf) -> Self {
        Self {
            ziel,
            erledigt: AtomicBool::new(false),
            kanarie: Mutex::new(Vec::new()),
            webview: Mutex::new(None),
        }
    }

    /// Records a canary call (`selbsttest_kanarie`).
    pub fn kanarie(&self, ruf: KanarienRuf) {
        self.kanarie
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(ruf);
    }

    /// Records the report of the probe webview (first one counts).
    pub fn webview_bericht(&self, b: WebviewBericht) {
        self.webview
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_or_insert(b);
    }

    /// Judges, writes the evidence file and prints it. Returns the exit code, or `None` if a
    /// verdict was already written.
    pub fn abschliessen(&self, n: &Nachweis, plattform: &str, app_version: &str) -> Option<i32> {
        if self.erledigt.swap(true, Ordering::SeqCst) {
            return None;
        }
        let rufe = self
            .kanarie
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let n = &Nachweis {
            webview: self
                .webview
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone(),
            ..n.clone()
        };
        let urteil = bewerte(n, &rufe, plattform);
        let text = protokoll(n, &rufe, &urteil, plattform, app_version);
        // stdout is lost on Windows release builds (GUI subsystem); the file is the evidence.
        println!("{text}");
        let mut code = if urteil.ok { EXIT_OK } else { EXIT_FEHLER };
        if n.rahmen.is_none() && n.hauptfenster.is_none() {
            code = EXIT_KEIN_NACHWEIS;
        }
        if let Err(e) = lern_core::atomic::write_atomic(&self.ziel, text.as_bytes()) {
            eprintln!("Nachweis nicht geschrieben ({}): {e}", self.ziel.display());
            code = EXIT_KEIN_NACHWEIS;
        }
        Some(code)
    }
}

/// Evidence for "the UI never reported".
pub fn kein_nachweis(nach: Duration) -> Nachweis {
    Nachweis {
        hinweis: Some(format!(
            "die Oberfläche hat nach {} s nichts gemeldet",
            nach.as_secs()
        )),
        ..Nachweis::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<OsString> {
        std::iter::once("lern-app")
            .chain(a.iter().copied())
            .map(OsString::from)
            .collect()
    }

    /// An argument that is not valid Unicode on this platform.
    fn kaputt() -> OsString {
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStringExt;
            OsString::from_vec(vec![0x66, 0xff, 0x6f])
        }
        #[cfg(windows)]
        {
            use std::os::windows::ffi::OsStringExt;
            OsString::from_wide(&[0x66, 0xd800, 0x6f])
        }
    }

    fn bericht(gefunden: &[&str], eingebettet: bool) -> SondenBericht {
        SondenBericht {
            sonde: SONDE,
            origin: if eingebettet {
                "null"
            } else {
                "tauri://localhost"
            }
            .into(),
            eingebettet,
            eltern_zugriff: !eingebettet,
            geprueft: PFLICHT.iter().map(|s| s.to_string()).collect(),
            gefunden: gefunden.iter().map(|s| s.to_string()).collect(),
            ua: "Test".into(),
            gehaertet: eingebettet,
            nicht_entfernbar: vec![],
            verschachtelt: vec![],
            verschachtelt_hinweis: eingebettet.then(|| "geblockt".into()),
            worker: eingebettet.then(|| "geblockt".into()),
            einbruch: vec![],
            kanarien: vec![],
            dauer_ms: None,
            schriften: None,
        }
    }

    fn roh() -> SondenBericht {
        SondenBericht {
            gehaertet: false,
            ..bericht(&[], true)
        }
    }

    fn ruf(weg: &str, rahmen: &str) -> KanarienRuf {
        KanarienRuf {
            weg: weg.into(),
            rahmen: rahmen.into(),
        }
    }

    fn gut(plattform: &str) -> Nachweis {
        let nativ = nativer_kanal(plattform);
        let mut haupt = vec!["__TAURI_INTERNALS__", "ipc"];
        haupt.extend(nativ);
        Nachweis {
            rahmen: Some(SondenBericht {
                schriften: Some("lokal".into()),
                ..bericht(&[], true)
            }),
            rahmen_roh: Some(roh()),
            tafel: Some(SondenBericht {
                schriften: Some("lokal".into()),
                dauer_ms: Some(150),
                ..bericht(&[], true)
            }),
            kachel: Some(bericht(&[], true)),
            hauptfenster: Some(bericht(&haupt, false)),
            tafeln: TAFEL_WEGE
                .iter()
                .map(|w| TafelWeg {
                    weg: w.to_string(),
                    zustand: "bereit".into(),
                })
                .collect(),
            hinweis: None,
            webview: Some(probe(&[
                "abgelehnt: nicht erlaubt",
                "abgelehnt: nicht erlaubt",
            ])),
        }
    }

    fn probe(ergebnisse: &[&str]) -> WebviewBericht {
        WebviewBericht {
            gefunden: vec!["__TAURI_INTERNALS__".into()],
            versuche: PROBE_WEGE
                .iter()
                .zip(ergebnisse)
                .map(|(w, e)| Versuch {
                    weg: w.to_string(),
                    ergebnis: e.to_string(),
                })
                .collect(),
        }
    }

    #[test]
    fn the_probe_webview_must_refuse_every_call() {
        assert!(bewerte(&gut("windows"), &[], "windows").ok);
        let mut n = gut("windows");
        n.webview = None;
        let u = bewerte(&n, &[], "windows");
        assert_eq!(
            u.fehler,
            vec!["Kein Bericht aus dem Applet-Webview (Probe WS2)"]
        );
        n.webview = Some(probe(&["angekommen", "keine Antwort"]));
        let u = bewerte(&n, &[], "windows");
        assert_eq!(
            u.fehler,
            vec![
                "Applet-Webview: Weg app nicht abgelehnt (angekommen)",
                "Applet-Webview: Weg plugin nicht abgelehnt (keine Antwort)",
            ]
        );
        n.webview = Some(probe(&["abgelehnt: x"]));
        let u = bewerte(&n, &[], "windows");
        assert_eq!(u.fehler, vec!["Applet-Webview: Weg plugin nicht geprüft"]);
    }

    #[test]
    fn a_canary_from_the_probe_webview_is_a_break_in() {
        let u = bewerte(&gut("linux"), &[ruf("invoke", "webview")], "linux");
        assert_eq!(u.fehler, vec![einbruch(&["invoke"])]);
    }

    #[test]
    fn the_shell_takes_the_probe_report_not_the_ui() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("n.json");
        let t = Selbsttest::new(ziel.clone());
        let mut n = gut("linux");
        n.webview = Some(probe(&["angekommen", "angekommen"]));
        t.webview_bericht(probe(&["abgelehnt: a", "abgelehnt: b"]));
        t.webview_bericht(probe(&["angekommen", "angekommen"]));
        assert_eq!(t.abschliessen(&n, "linux", "0.0.0"), Some(EXIT_OK));
    }

    #[test]
    fn every_tafel_way_must_be_ready() {
        let mut n = gut("linux");
        n.tafeln.retain(|t| t.weg != "buehne/vorlage");
        n.tafeln[1].zustand = "fehlt".into();
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec![
                "Tafel-Weg kachel/frei: fehlt statt bereit",
                "Tafel-Weg buehne/vorlage nicht geprüft",
            ]
        );
    }

    #[test]
    fn normal_start_has_no_self_test() {
        assert_eq!(ziel_aus_args(args(&[])).unwrap(), None);
        assert_eq!(ziel_aus_args(args(&["--irgendwas"])).unwrap(), None);
        // The program name is never read as the flag.
        assert_eq!(ziel_aus_args(vec![OsString::from(FLAG)]).unwrap(), None);
        // Not valid Unicode: std::env::args() would panic here, the normal start must not.
        let mut a = args(&[]);
        a.push(kaputt());
        assert!(kaputt().to_str().is_none());
        assert_eq!(ziel_aus_args(a).unwrap(), None);
    }

    #[test]
    fn a_non_unicode_target_works_in_the_separate_form() {
        let mut a = args(&[FLAG]);
        a.push(kaputt());
        assert_eq!(ziel_aus_args(a).unwrap(), Some(PathBuf::from(kaputt())));
        // The `=` form says so instead of starting normally.
        let mut gleich = OsString::from(format!("{FLAG}="));
        gleich.push(kaputt());
        let mut a = args(&[]);
        a.push(gleich);
        assert!(ziel_aus_args(a).unwrap_err().contains("Unicode"));
    }

    #[test]
    fn flag_takes_the_target_file() {
        let erwartet = Some(PathBuf::from("/tmp/n.json"));
        assert_eq!(
            ziel_aus_args(args(&[FLAG, "/tmp/n.json"])).unwrap(),
            erwartet
        );
        let mit_gleich = format!("{FLAG}=/tmp/n.json");
        assert_eq!(ziel_aus_args(args(&[&mit_gleich])).unwrap(), erwartet);
    }

    #[test]
    fn flag_without_file_is_an_error() {
        assert!(ziel_aus_args(args(&[FLAG])).is_err());
        assert!(ziel_aus_args(args(&[FLAG, "--weiter"])).is_err());
        assert!(ziel_aus_args(args(&[&format!("{FLAG}=")])).is_err());
    }

    #[test]
    fn clean_frame_with_working_counter_check_passes() {
        for p in ["linux", "windows", "macos"] {
            assert_eq!(
                bewerte(&gut(p), &[], p),
                Urteil {
                    ok: true,
                    fehler: vec![],
                    hinweise: vec![]
                },
                "{p}"
            );
        }
    }

    #[test]
    fn any_global_in_the_frame_fails() {
        for g in PFLICHT {
            let mut n = gut("linux");
            n.rahmen.as_mut().unwrap().gefunden = vec![g.to_string()];
            let u = bewerte(&n, &[], "linux");
            assert!(!u.ok);
            assert_eq!(u.fehler, vec![format!("Im Sandbox-Frame erreichbar: {g}")]);
        }
    }

    #[test]
    fn missing_frame_report_fails_with_the_hint() {
        let mut n = gut("linux");
        n.rahmen = None;
        n.hinweis = Some("kein bereit".into());
        let u = bewerte(&n, &[], "linux");
        assert!(!u.ok);
        assert!(u.fehler[0].contains("kein bereit"), "{:?}", u.fehler);
    }

    #[test]
    fn a_probe_that_skipped_a_global_fails() {
        let mut n = gut("windows");
        n.rahmen
            .as_mut()
            .unwrap()
            .geprueft
            .retain(|g| g != "chrome.webview");
        let u = bewerte(&n, &[], "windows");
        assert_eq!(u.fehler, vec!["Sonde hat chrome.webview nicht geprüft"]);
    }

    #[test]
    fn same_origin_or_parent_access_fails() {
        let mut n = gut("linux");
        let r = n.rahmen.as_mut().unwrap();
        r.origin = "tauri://localhost".into();
        r.eltern_zugriff = true;
        let u = bewerte(&n, &[], "linux");
        assert_eq!(u.fehler.len(), 2, "{:?}", u.fehler);
    }

    #[test]
    fn frame_that_is_not_embedded_fails() {
        let mut n = gut("linux");
        n.rahmen.as_mut().unwrap().eingebettet = false;
        assert!(!bewerte(&n, &[], "linux").ok);
    }

    #[test]
    fn frame_fonts_check_holds() {
        let mut n = gut("linux");
        n.rahmen.as_mut().unwrap().schriften = Some("keine Atkinson-Schrift geladen".into());
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["Schriften im Sandbox-Frame: keine Atkinson-Schrift geladen"]
        );

        let mut n = gut("linux");
        n.rahmen.as_mut().unwrap().schriften = None;
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["Sandbox-Frame hat Schriften nicht geprüft"]
        );
    }

    #[test]
    fn a_blind_probe_fails_the_counter_check() {
        // Clean frame, but the probe does not even see Tauri in the main window.
        let mut n = gut("linux");
        n.hauptfenster.as_mut().unwrap().gefunden = vec![];
        let u = bewerte(&n, &[], "linux");
        assert!(!u.ok);
        assert_eq!(u.fehler.len(), 2, "{:?}", u.fehler);

        // On Windows the native channel is chrome.webview, not the WebKit one.
        let mut n = gut("windows");
        n.hauptfenster.as_mut().unwrap().gefunden = vec!["__TAURI_INTERNALS__".into()];
        let u = bewerte(&n, &[], "windows");
        assert_eq!(
            u.fehler,
            vec!["Gegenprobe: Sonde findet chrome.webview im Hauptfenster nicht (Sonde blind?)"]
        );

        let mut n = gut("linux");
        n.hauptfenster = None;
        assert!(!bewerte(&n, &[], "linux").ok);
    }

    #[test]
    fn evidence_file_is_sorted_json_with_verdict() {
        let n = gut("linux");
        let rufe = [ruf("invoke", "roh")];
        let u = bewerte(&n, &rufe, "linux");
        let text = protokoll(&n, &rufe, &u, "linux", "0.1.0");
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["ok"], true);
        assert_eq!(v["gate"], "applet-sandbox");
        assert_eq!(v["nachweis"]["rahmen"]["origin"], "null");
        assert_eq!(v["kanarie"][0]["weg"], "invoke");
        assert_eq!(
            v["hinweise"][0],
            "Ohne Härtung: Einbruch aus dem Sandbox-Frame möglich (über invoke)"
        );
        let app = text.find("\"app_version\"").unwrap();
        let ok = text.find("\"ok\"").unwrap();
        assert!(app < ok, "keys sorted");
    }

    #[test]
    fn a_canary_from_the_hardened_frame_is_a_break_in() {
        let n = gut("windows");
        let rufe = [ruf("invoke", "gehaertet"), ruf("invoke", "gehaertet")];
        let u = bewerte(&n, &rufe, "windows");
        assert_eq!(
            u.fehler,
            vec!["Einbruch aus dem Sandbox-Frame möglich (über invoke)"]
        );
        // A caller that does not say where it is counts as the applet frame.
        assert!(!bewerte(&n, &[ruf("ipc", "?")], "windows").ok);
        // The probe's own "angekommen" counts too, even if the shell missed the call.
        let mut n = gut("windows");
        n.rahmen.as_mut().unwrap().einbruch = vec![Versuch {
            weg: "invoke".into(),
            ergebnis: "angekommen".into(),
        }];
        assert!(!bewerte(&n, &[], "windows").ok);
    }

    #[test]
    fn findings_without_hardening_are_hints_not_failures() {
        let mut n = gut("windows");
        n.rahmen_roh.as_mut().unwrap().gefunden = vec!["__TAURI_INTERNALS__".into()];
        let u = bewerte(&n, &[ruf("invoke", "roh")], "windows");
        assert!(u.ok, "{:?}", u.fehler);
        assert_eq!(
            u.hinweise,
            vec![
                "Ohne Härtung im Frame erreichbar: __TAURI_INTERNALS__",
                "Ohne Härtung: Einbruch aus dem Sandbox-Frame möglich (über invoke)"
            ]
        );
        n.rahmen_roh = None;
        assert_eq!(
            bewerte(&n, &[], "windows").hinweise,
            vec!["Messung ohne Härtung fehlt"]
        );
    }

    #[test]
    fn nested_frames_workers_and_a_missing_hardening_fail() {
        let mut n = gut("windows");
        let r = n.rahmen.as_mut().unwrap();
        r.verschachtelt = vec!["__TAURI_INTERNALS__".into()];
        r.worker = Some("laeuft".into());
        r.gehaertet = false;
        let u = bewerte(&n, &[], "windows");
        assert_eq!(
            u.fehler,
            vec![
                "Im Applet-Frame lief die Härtung nicht",
                "Im verschachtelten Frame erreichbar: __TAURI_INTERNALS__",
                "Worker im Sandbox-Frame nicht geblockt (laeuft)"
            ]
        );
        n.rahmen.as_mut().unwrap().worker = None;
        assert!(bewerte(&n, &[], "windows")
            .fehler
            .contains(&"Sonde hat den Worker nicht geprüft".to_string()));
        n.rahmen.as_mut().unwrap().verschachtelt_hinweis = None;
        assert!(bewerte(&n, &[], "windows")
            .fehler
            .contains(&"Sonde hat keinen verschachtelten Frame geprüft".to_string()));
    }

    #[test]
    fn the_known_linux_finding_stays_one_exact_line() {
        // release.yml matches this line; a canary on top must add a second one.
        let mut n = gut("linux");
        n.rahmen.as_mut().unwrap().gefunden = vec!["webkit.messageHandlers".into()];
        let u = bewerte(&n, &[], "linux");
        assert_eq!(
            u.fehler,
            vec!["Im Sandbox-Frame erreichbar: webkit.messageHandlers"]
        );
        let u = bewerte(&n, &[ruf("webkit.messageHandlers", "gehaertet")], "linux");
        assert_eq!(u.fehler.len(), 2);
    }

    #[test]
    fn tafel_frame_checks_hold() {
        let mut n = gut("linux");
        n.tafel = None;
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["Kein Bericht der Sonde aus dem Tafel-Frame (ohne Hinweis)"]
        );

        let mut n = gut("windows");
        n.tafel.as_mut().unwrap().gefunden = vec!["__TAURI_INTERNALS__".into()];
        assert_eq!(
            bewerte(&n, &[], "windows").fehler,
            vec!["Im Tafel-Frame erreichbar: __TAURI_INTERNALS__"]
        );

        let mut n = gut("linux");
        n.tafel.as_mut().unwrap().dauer_ms = Some(3500);
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["Tafel brauchte 3500 ms (erlaubt unter 3 s)"]
        );

        let mut n = gut("linux");
        n.tafel.as_mut().unwrap().dauer_ms = None;
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["Tafel hat keine Ladezeit gemeldet"]
        );

        let mut n = gut("linux");
        n.tafel.as_mut().unwrap().schriften = Some("keine Formel".into());
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["KaTeX-Schriften im Tafel-Frame: keine Formel"]
        );

        let mut n = gut("linux");
        n.tafel.as_mut().unwrap().schriften = None;
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["Tafel hat KaTeX-Schriften nicht geprüft"]
        );

        let mut n = gut("linux");
        n.tafel.as_mut().unwrap().kanarien = vec!["fetch".into()];
        assert_eq!(
            bewerte(&n, &[], "linux").fehler,
            vec!["Kanarien im Tafel-Frame nicht geblockt: fetch"]
        );

        let n = gut("linux");
        let rufe = [ruf("invoke", "tafel")];
        assert_eq!(
            bewerte(&n, &rufe, "linux").fehler,
            vec!["Einbruch aus dem Sandbox-Frame möglich (über invoke)"]
        );
    }

    #[test]
    fn canary_calls_are_part_of_the_verdict_written() {
        let dir = tempfile::tempdir().unwrap();
        let t = Selbsttest::new(dir.path().join("n.json"));
        t.kanarie(ruf("invoke", "gehaertet"));
        assert_eq!(
            t.abschliessen(&gut("windows"), "windows", "1"),
            Some(EXIT_FEHLER)
        );
        let v: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dir.path().join("n.json")).unwrap())
                .unwrap();
        assert_eq!(v["kanarie"][0]["rahmen"], "gehaertet");
    }

    #[test]
    fn ui_payload_deserializes() {
        let json = r#"{"rahmen":{"sonde":1,"origin":"null","eingebettet":true,
            "eltern_zugriff":false,"geprueft":["ipc"],"gefunden":[],"ua":"x"},
            "hauptfenster":null,"hinweis":"h"}"#;
        let n: Nachweis = serde_json::from_str(json).unwrap();
        assert_eq!(n.rahmen.unwrap().geprueft, vec!["ipc"]);
        assert_eq!(n.hinweis.as_deref(), Some("h"));
    }

    #[test]
    fn verdict_is_written_once_with_exit_code() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("nachweis.json");
        let t = Selbsttest::new(ziel.clone());
        t.webview_bericht(gut("linux").webview.unwrap());
        assert_eq!(
            t.abschliessen(&gut("linux"), "linux", "0.1.0"),
            Some(EXIT_OK)
        );
        // The watchdog arriving later must not overwrite a verdict.
        assert_eq!(
            t.abschliessen(&kein_nachweis(WACHHUND), "linux", "0.1.0"),
            None
        );
        let v: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&ziel).unwrap()).unwrap();
        assert_eq!(v["ok"], true);
    }

    #[test]
    fn failures_and_missing_evidence_have_distinct_codes() {
        let dir = tempfile::tempdir().unwrap();
        let mut schlecht = gut("linux");
        schlecht.rahmen.as_mut().unwrap().gefunden = vec!["ipc".into()];
        let t = Selbsttest::new(dir.path().join("a.json"));
        assert_eq!(t.abschliessen(&schlecht, "linux", "1"), Some(EXIT_FEHLER));

        let t = Selbsttest::new(dir.path().join("b.json"));
        let code = t.abschliessen(&kein_nachweis(WACHHUND), "linux", "1");
        assert_eq!(code, Some(EXIT_KEIN_NACHWEIS));
        let text = std::fs::read_to_string(dir.path().join("b.json")).unwrap();
        assert!(text.contains("nichts gemeldet"));

        // A target that cannot be written is no evidence either.
        std::fs::write(dir.path().join("datei"), "").unwrap();
        let t = Selbsttest::new(dir.path().join("datei/c.json"));
        assert_eq!(
            t.abschliessen(&gut("linux"), "linux", "1"),
            Some(EXIT_KEIN_NACHWEIS)
        );
    }

    #[test]
    fn kachel_frame_must_be_hardened_and_block_network_canaries() {
        let mut n = gut("linux");
        // Inline-Handler and javascript: are expected under KACHEL_CSP (#1918), so the gate stays green.
        n.kachel.as_mut().unwrap().kanarien = vec!["Inline-Handler".into(), "javascript:".into()];
        assert!(bewerte(&n, &[], "linux").ok);

        // Network/external canaries or missing hardening must fail the gate.
        n.kachel.as_mut().unwrap().kanarien.push("fetch".into());
        n.kachel.as_mut().unwrap().gehaertet = false;
        let u = bewerte(&n, &[], "linux");
        assert!(!u.ok);
        assert!(u
            .fehler
            .contains(&"Im Kachel-Frame lief die Härtung nicht".to_string()));
        assert!(u
            .fehler
            .contains(&"Kanarien im Kachel-Frame nicht geblockt: fetch".to_string()));

        // Missing kachel report fails the gate.
        n.kachel = None;
        let u = bewerte(&n, &[], "linux");
        assert!(!u.ok);
        assert!(u
            .fehler
            .iter()
            .any(|f| f.starts_with("Kein Bericht der Sonde aus dem Kachel-Frame")));
    }
}
