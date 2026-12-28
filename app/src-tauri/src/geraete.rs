//! Which microphone and which output the learner picked (Einstellungen › Sprache). The choice is
//! made per device: the webview keeps it in its own storage and hands it over at app start, so
//! it never reaches the vault (device names differ on every machine). Dictation, the live mode and
//! reading aloud open their devices through [`eingang`] and [`ausgang`], so one choice covers all.

use serde::Serialize;

#[cfg(feature = "sprache")]
mod echt {
    use std::collections::HashMap;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use cpal::traits::{DeviceTrait, HostTrait};
    use lern_sprache::geraete::{pegel, testton, waehle};
    use tauri::{Emitter, Manager};

    use crate::lautsprecher::Wiedergabe;
    use crate::mikrofon::SystemMikrofon;
    use crate::sprache::{Aufnahme, Mikrofon};

    /// Tauri event emitted when the active audio output disappears or the system default switches
    /// without moving to a newly appeared device (FB3064).
    pub const AUSGABE_GETRENNT_EREIGNIS: &str = "ausgabe-getrennt";
    const AUSGABE_TAKT: Duration = Duration::from_millis(500);
    /// How many 500 ms polls a newly appeared output stays eligible for a delayed default switch
    /// (for example USB/Bluetooth devices that show up before the sound server switches default).
    const NEUES_GERAET_SCHRITTE: u8 = 10;

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct AusgabeZustand {
        pub ausgaenge: Vec<String>,
        pub standard: Option<String>,
        pub gewaehlt: Option<String>,
    }

    fn ausgabe_getrennt_mit(
        vorher: &AusgabeZustand,
        nachher: &AusgabeZustand,
        kuerzlich_neu: &HashMap<String, u8>,
    ) -> bool {
        if vorher.gewaehlt != nachher.gewaehlt {
            return false;
        }
        let gewaehlt_aktiv = vorher
            .gewaehlt
            .as_deref()
            .filter(|g| !g.is_empty() && vorher.ausgaenge.iter().any(|a| a == g));
        if let Some(aktiv) = gewaehlt_aktiv {
            return !nachher.ausgaenge.iter().any(|a| a == aktiv);
        }
        let alt = vorher.standard.as_deref();
        if alt.is_some_and(|a| vorher.ausgaenge.iter().any(|x| x == a)) {
            if let Some(aktiv) = alt {
                if !nachher.ausgaenge.iter().any(|a| a == aktiv) {
                    return true;
                }
            }
        }
        if vorher.standard.is_some() && nachher.standard != vorher.standard {
            let auf_neues_geraet = nachher.standard.as_deref().is_some_and(|s| {
                nachher.ausgaenge.iter().any(|a| a == s)
                    && (!vorher.ausgaenge.iter().any(|a| a == s) || kuerzlich_neu.contains_key(s))
            });
            return !auf_neues_geraet;
        }
        false
    }

    /// Returns `true` when the active output disappeared or (when using the system default) the
    /// default switched to an output that was already present. Plugging in headphones returns
    /// `false`.
    #[cfg(test)]
    pub fn ausgabe_getrennt(vorher: &AusgabeZustand, nachher: &AusgabeZustand) -> bool {
        ausgabe_getrennt_mit(vorher, nachher, &HashMap::new())
    }

    pub(crate) fn beobachte_ausgabe_mit(
        mut lese: impl FnMut() -> AusgabeZustand,
        mut bei_trennung: impl FnMut(),
        mut weiter: impl FnMut() -> bool,
    ) {
        let mut vorher = lese();
        let mut kuerzlich_neu: HashMap<String, u8> = HashMap::new();
        while weiter() {
            let nachher = lese();
            if vorher.gewaehlt != nachher.gewaehlt {
                kuerzlich_neu.clear();
                vorher = nachher;
                continue;
            }
            kuerzlich_neu.retain(|name, rest| {
                if *rest <= 1 || !nachher.ausgaenge.iter().any(|a| a == name) {
                    return false;
                }
                *rest -= 1;
                true
            });
            for geraet in &nachher.ausgaenge {
                if !vorher.ausgaenge.iter().any(|a| a == geraet) {
                    kuerzlich_neu.insert(geraet.clone(), NEUES_GERAET_SCHRITTE);
                }
            }
            if ausgabe_getrennt_mit(&vorher, &nachher, &kuerzlich_neu) {
                bei_trennung();
            }
            vorher = nachher;
        }
    }

    #[derive(Default)]
    pub struct Wahl {
        eingang: Option<String>,
        ausgang: Option<String>,
    }

    static WAHL: Mutex<Wahl> = Mutex::new(Wahl {
        eingang: None,
        ausgang: None,
    });
    /// The microphone behind the level meter while the settings page shows it.
    static PEGEL: Mutex<Option<Box<dyn Aufnahme>>> = Mutex::new(None);

    pub fn sperre<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
        m.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn setze(eingang: Option<String>, ausgang: Option<String>) {
        *sperre(&WAHL) = Wahl { eingang, ausgang };
    }

    fn name_von(geraet: &cpal::Device) -> String {
        geraet
            .description()
            .map(|d| d.name().to_string())
            .unwrap_or_default()
    }

    pub fn eingaenge() -> Vec<String> {
        let host = cpal::default_host();
        host.input_devices()
            .map(|i| i.map(|g| name_von(&g)).collect())
            .unwrap_or_default()
    }

    pub fn ausgaenge() -> Vec<String> {
        let host = cpal::default_host();
        host.output_devices()
            .map(|i| i.map(|g| name_von(&g)).collect())
            .unwrap_or_default()
    }

    pub fn standard_eingang() -> Option<String> {
        cpal::default_host()
            .default_input_device()
            .map(|g| name_von(&g))
    }

    pub fn standard_ausgang() -> Option<String> {
        cpal::default_host()
            .default_output_device()
            .map(|g| name_von(&g))
    }

    /// Parses `pactl list short sinks` lines (`index<tab>name<tab>driver<tab>spec<tab>state`).
    /// Keeps all states because PipeWire suspends idle outputs between sentences.
    #[cfg(target_os = "linux")]
    pub(crate) fn parse_pactl_sinks(liste: &str) -> Vec<String> {
        liste
            .lines()
            .filter_map(|zeile| {
                zeile
                    .split('\t')
                    .nth(1)
                    .or_else(|| zeile.split_whitespace().nth(1))
            })
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_string)
            .collect()
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn pactl_ausgabe_mit(
        mut run: impl FnMut(&[&str]) -> Option<String>,
    ) -> Option<(Vec<String>, Option<String>)> {
        let sinks = parse_pactl_sinks(&run(&["list", "short", "sinks"])?);
        let standard =
            Some(run(&["get-default-sink"])?.trim().to_string()).filter(|s| !s.is_empty());
        Some((sinks, standard))
    }

    #[cfg(target_os = "linux")]
    fn linux_ausgabe() -> Option<(Vec<String>, Option<String>)> {
        pactl_ausgabe_mit(|args| {
            let out = std::process::Command::new("pactl")
                .args(args)
                .output()
                .ok()?;
            if !out.status.success() {
                return None;
            }
            Some(String::from_utf8_lossy(&out.stdout).into_owned())
        })
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn linux_ausgabe_zustand_mit(
        gewaehlt: Option<String>,
        letzter_pactl: &mut Option<AusgabeZustand>,
        mut lese_pactl: impl FnMut() -> Option<(Vec<String>, Option<String>)>,
        mut lese_cpal: impl FnMut() -> (Vec<String>, Option<String>),
    ) -> AusgabeZustand {
        // Only query pactl for the system default so explicit ALSA choices stay in cpal's namespace.
        if gewaehlt.as_deref().is_none_or(str::is_empty) {
            if let Some((ausgaenge, standard)) = lese_pactl() {
                let z = AusgabeZustand {
                    ausgaenge,
                    standard,
                    gewaehlt,
                };
                *letzter_pactl = Some(z.clone());
                return z;
            }
            // Keep the last pactl snapshot across transient server errors instead of flipping to cpal.
            if let Some(prev) = letzter_pactl.clone() {
                return prev;
            }
        } else {
            *letzter_pactl = None;
        }
        let (ausgaenge, standard) = lese_cpal();
        AusgabeZustand {
            ausgaenge,
            standard,
            gewaehlt,
        }
    }

    #[cfg(not(target_os = "linux"))]
    pub fn ausgabe_zustand() -> AusgabeZustand {
        let gewaehlt = sperre(&WAHL).ausgang.clone();
        AusgabeZustand {
            ausgaenge: ausgaenge(),
            standard: standard_ausgang(),
            gewaehlt,
        }
    }

    /// Watches the active native output device on a background thread so disconnect handling does
    /// not depend on webview media permissions.
    pub fn starte_ausgabe_waechter(app: tauri::AppHandle) {
        let _ = std::thread::Builder::new()
            .name("ausgabe-waechter".into())
            .spawn(move || {
                #[cfg(target_os = "linux")]
                let mut letzter_pactl = None;
                let lese = || {
                    #[cfg(target_os = "linux")]
                    {
                        let gewaehlt = sperre(&WAHL).ausgang.clone();
                        linux_ausgabe_zustand_mit(
                            gewaehlt,
                            &mut letzter_pactl,
                            linux_ausgabe,
                            || (ausgaenge(), standard_ausgang()),
                        )
                    }
                    #[cfg(not(target_os = "linux"))]
                    ausgabe_zustand()
                };
                beobachte_ausgabe_mit(
                    lese,
                    || {
                        crate::live::ausgabe_stumm(&app.state::<crate::live::LiveState>());
                        let _ = app.emit(AUSGABE_GETRENNT_EREIGNIS, ());
                    },
                    || {
                        std::thread::sleep(AUSGABE_TAKT);
                        true
                    },
                );
            });
    }

    /// The chosen microphone, or the system default when none is chosen or the chosen one is not
    /// plugged in any more (then it says so on stderr, the settings page says it too).
    pub fn eingang() -> Option<cpal::Device> {
        let host = cpal::default_host();
        let gewuenscht = sperre(&WAHL).eingang.clone();
        if gewuenscht.is_some() {
            let geraete: Vec<cpal::Device> = host
                .input_devices()
                .map(|i| i.collect())
                .unwrap_or_default();
            let namen: Vec<String> = geraete.iter().map(name_von).collect();
            let treffer = waehle(&namen, gewuenscht.as_deref());
            if let Some(i) = treffer.index {
                return geraete.into_iter().nth(i);
            }
            eprintln!("Mikrofon: das gewählte Gerät fehlt, der Systemstandard wird benutzt.");
        }
        host.default_input_device()
    }

    /// Like [`eingang`], for the output.
    pub fn ausgang() -> Option<cpal::Device> {
        let host = cpal::default_host();
        let gewuenscht = sperre(&WAHL).ausgang.clone();
        if gewuenscht.is_some() {
            let geraete: Vec<cpal::Device> = host
                .output_devices()
                .map(|i| i.collect())
                .unwrap_or_default();
            let namen: Vec<String> = geraete.iter().map(name_von).collect();
            let treffer = waehle(&namen, gewuenscht.as_deref());
            if let Some(i) = treffer.index {
                return geraete.into_iter().nth(i);
            }
            eprintln!("Lautsprecher: das gewählte Gerät fehlt, der Systemstandard wird benutzt.");
        }
        host.default_output_device()
    }

    pub fn pegel_start() -> Result<(), String> {
        let mut offen = sperre(&PEGEL);
        if offen.is_none() {
            *offen = Some(SystemMikrofon.starte()?);
        }
        Ok(())
    }

    /// 0 to 1 for what came in since the last call.
    pub fn pegel_lies() -> f32 {
        sperre(&PEGEL)
            .as_mut()
            .map_or(0.0, |a| pegel(&a.nimm().mono))
    }

    pub fn pegel_stopp() {
        // Drop outside the lock so joining the cpal teardown thread never blocks pegel_lies/start.
        let aufnahme = sperre(&PEGEL).take();
        drop(aufnahme);
    }

    /// Plays a short tone on the chosen output and returns when it has sounded.
    pub fn teste_ausgang() -> Result<(), String> {
        let w = Wiedergabe::oeffne()?;
        w.gib(&testton(w.rate()));
        w.freigeben();
        let frist = Instant::now() + Duration::from_secs(3);
        while w.uebrig() > 0 && Instant::now() < frist {
            std::thread::sleep(Duration::from_millis(20));
        }
        // The device still holds a buffer of what it just took.
        std::thread::sleep(Duration::from_millis(200));
        Ok(())
    }
}

#[cfg(feature = "sprache")]
pub use echt::{ausgang, eingang, starte_ausgabe_waechter};

/// What the settings page lists: the names the system reports and its defaults.
#[derive(Debug, Serialize)]
pub struct Geraete {
    pub eingaenge: Vec<String>,
    pub ausgaenge: Vec<String>,
    pub standard_eingang: Option<String>,
    pub standard_ausgang: Option<String>,
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn geraete_liste() -> Result<Geraete, String> {
    // Asking the system for devices can take a moment (WASAPI), so not on the async runtime.
    tauri::async_runtime::spawn_blocking(|| Geraete {
        eingaenge: echt::eingaenge(),
        ausgaenge: echt::ausgaenge(),
        standard_eingang: echt::standard_eingang(),
        standard_ausgang: echt::standard_ausgang(),
    })
    .await
    .map_err(|e| e.to_string())
}

/// `None` is the system default. Applies to the next recording or playback, not to a running one.
#[cfg(feature = "sprache")]
#[tauri::command]
pub fn geraete_waehlen(eingang: Option<String>, ausgang: Option<String>) {
    echt::setze(eingang, ausgang);
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn geraete_testton() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(echt::teste_ausgang)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn geraete_pegel_start() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(echt::pegel_start)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub fn geraete_pegel() -> f32 {
    echt::pegel_lies()
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn geraete_pegel_stopp() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(echt::pegel_stopp)
        .await
        .map_err(|e| e.to_string())
}

/// The level of the microphone that records now (dictation, live mode, voice feedback): the peak
/// since the last call. The view polls it to show a meter and to notice a microphone without sound.
#[cfg(feature = "sprache")]
#[tauri::command]
pub fn mikrofon_pegel() -> f32 {
    crate::mikrofon::spitze_lesen()
}

#[cfg(not(feature = "sprache"))]
mod ohne {
    use super::Geraete;
    const NICHT_EINGEBAUT: &str = "Diese Fassung hat keine Sprache eingebaut.";

    #[tauri::command]
    pub async fn geraete_liste() -> Result<Geraete, String> {
        Err(NICHT_EINGEBAUT.to_string())
    }
    #[tauri::command]
    pub fn geraete_waehlen(_eingang: Option<String>, _ausgang: Option<String>) {}
    #[tauri::command]
    pub async fn geraete_testton() -> Result<(), String> {
        Err(NICHT_EINGEBAUT.to_string())
    }
    #[tauri::command]
    pub async fn geraete_pegel_start() -> Result<(), String> {
        Err(NICHT_EINGEBAUT.to_string())
    }
    #[tauri::command]
    pub fn geraete_pegel() -> f32 {
        0.0
    }
    #[tauri::command]
    pub async fn geraete_pegel_stopp() -> Result<(), String> {
        Ok(())
    }
    #[tauri::command]
    pub fn mikrofon_pegel() -> f32 {
        0.0
    }
}
#[cfg(not(feature = "sprache"))]
pub use ohne::*;

#[cfg(all(test, feature = "sprache"))]
mod tests {
    use super::echt::{ausgabe_getrennt, beobachte_ausgabe_mit, AusgabeZustand};
    use std::cell::Cell;

    fn zustand(
        ausgaenge: &[&str],
        standard: Option<&str>,
        gewaehlt: Option<&str>,
    ) -> AusgabeZustand {
        AusgabeZustand {
            ausgaenge: ausgaenge.iter().map(|s| (*s).to_string()).collect(),
            standard: standard.map(str::to_string),
            gewaehlt: gewaehlt.map(str::to_string),
        }
    }

    #[test]
    fn detects_disconnect_of_active_default_output() {
        let vorher = zustand(&["Lautsprecher", "Kopfhörer"], Some("Kopfhörer"), None);
        let nachher = zustand(&["Lautsprecher"], Some("Lautsprecher"), None);
        assert!(ausgabe_getrennt(&vorher, &nachher));
    }

    #[test]
    fn detects_disconnect_when_only_output_disappears() {
        let vorher = zustand(&["Kopfhörer"], Some("Kopfhörer"), None);
        let nachher = zustand(&[], None, None);
        assert!(ausgabe_getrennt(&vorher, &nachher));
    }

    #[test]
    fn detects_default_switch_without_new_device() {
        let vorher = zustand(&["Lautsprecher", "Kopfhörer"], Some("Kopfhörer"), None);
        let nachher = zustand(&["Lautsprecher", "Kopfhörer"], Some("Lautsprecher"), None);
        assert!(ausgabe_getrennt(&vorher, &nachher));
    }

    #[test]
    fn does_not_trigger_when_plugging_in_headphones_changes_default() {
        let vorher = zustand(&["Lautsprecher"], Some("Lautsprecher"), None);
        let nachher = zustand(&["Lautsprecher", "Kopfhörer"], Some("Kopfhörer"), None);
        assert!(!ausgabe_getrennt(&vorher, &nachher));
    }

    #[test]
    fn detects_disconnect_of_explicitly_chosen_output_only() {
        let vorher = zustand(
            &["Lautsprecher", "Kopfhörer", "HDMI"],
            Some("Lautsprecher"),
            Some("Kopfhörer"),
        );
        let anderer_weg = zustand(
            &["Lautsprecher", "Kopfhörer"],
            Some("Lautsprecher"),
            Some("Kopfhörer"),
        );
        let gewaehlter_weg = zustand(
            &["Lautsprecher", "HDMI"],
            Some("Lautsprecher"),
            Some("Kopfhörer"),
        );
        assert!(!ausgabe_getrennt(&vorher, &anderer_weg));
        assert!(ausgabe_getrennt(&vorher, &gewaehlter_weg));
    }

    #[test]
    fn falls_back_to_standard_when_chosen_device_was_already_absent() {
        let vorher = zustand(&["Lautsprecher"], Some("Lautsprecher"), Some("Kopfhörer"));
        let nachher = zustand(&[], None, Some("Kopfhörer"));
        assert!(ausgabe_getrennt(&vorher, &nachher));
    }

    #[test]
    fn ignores_intentional_setting_change_and_default_appearing() {
        let vorher = zustand(&["Lautsprecher", "Kopfhörer"], Some("Lautsprecher"), None);
        let wahl_geaendert = zustand(
            &["Lautsprecher", "Kopfhörer"],
            Some("Lautsprecher"),
            Some("Kopfhörer"),
        );
        assert!(!ausgabe_getrennt(&vorher, &wahl_geaendert));

        let ohne_standard = zustand(&["Lautsprecher"], None, None);
        let mit_standard = zustand(&["Lautsprecher"], Some("Lautsprecher"), None);
        assert!(!ausgabe_getrennt(&ohne_standard, &mit_standard));
    }

    // Covers the cpal fallback (e.g. Linux without pactl) where the default name is not listed.
    #[test]
    fn does_not_false_alarm_when_standard_name_is_not_in_device_list() {
        let vorher = zustand(&["pipewire", "pulse"], Some("default"), None);
        let nachher = zustand(&["pipewire", "pulse"], Some("default"), None);
        assert!(!ausgabe_getrennt(&vorher, &nachher));
    }

    #[test]
    fn watcher_loop_updates_baseline_and_fires_once_per_disconnect() {
        let schnitte = [
            zustand(&["Lautsprecher"], Some("Lautsprecher"), None),
            zustand(&["Lautsprecher", "Kopfhörer"], Some("Kopfhörer"), None),
            zustand(&["Lautsprecher"], Some("Lautsprecher"), None),
            zustand(&["Lautsprecher"], Some("Lautsprecher"), None),
        ];
        let i = Cell::new(0usize);
        let mut meldungen = 0usize;
        beobachte_ausgabe_mit(
            || {
                let k = i.get();
                i.set(k + 1);
                schnitte[k].clone()
            },
            || meldungen += 1,
            || i.get() < schnitte.len(),
        );
        assert_eq!(meldungen, 1);
    }

    #[test]
    fn watcher_loop_ignores_delayed_default_switch_to_newly_plugged_device() {
        let schnitte = [
            zustand(&["Lautsprecher"], Some("Lautsprecher"), None),
            zustand(&["Lautsprecher", "Kopfhörer"], Some("Lautsprecher"), None),
            zustand(&["Lautsprecher", "Kopfhörer"], Some("Kopfhörer"), None),
            zustand(&["Lautsprecher", "Kopfhörer"], Some("Lautsprecher"), None),
        ];
        let i = Cell::new(0usize);
        let mut meldungen = Vec::new();
        beobachte_ausgabe_mit(
            || {
                let k = i.get();
                i.set(k + 1);
                schnitte[k].clone()
            },
            || meldungen.push(i.get()),
            || i.get() < schnitte.len(),
        );
        // Step 3 (index 2) is a delayed switch to the new headphones; step 4 (index 3) falls back
        // to the existing speakers and must trigger disconnect.
        assert_eq!(meldungen, vec![4]);
    }

    #[test]
    fn watcher_loop_still_reports_switch_to_existing_output_when_unrelated_device_appears() {
        let schnitte = [
            zustand(&["Lautsprecher", "Kopfhörer"], Some("Kopfhörer"), None),
            zustand(
                &["Lautsprecher", "Kopfhörer", "HDMI"],
                Some("Lautsprecher"),
                None,
            ),
        ];
        let i = Cell::new(0usize);
        let mut meldungen = 0usize;
        beobachte_ausgabe_mit(
            || {
                let k = i.get();
                i.set(k + 1);
                schnitte[k].clone()
            },
            || meldungen += 1,
            || i.get() < schnitte.len(),
        );
        assert_eq!(meldungen, 1);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn parse_pactl_sinks_extracts_all_sink_states_and_ignores_blank_lines() {
        let ausgabe = "\
47\talsa_output.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED

52\tbluez_output.AA_BB_CC.a2dp-sink\tPipeWire\ts16le 2ch 48000Hz\tRUNNING
55 alsa_output.usb-headset.analog-stereo PipeWire s24le 2ch 48000Hz IDLE
ungueltige-zeile
";
        assert_eq!(
            super::echt::parse_pactl_sinks(ausgabe),
            vec![
                "alsa_output.pci-0000_00_1f.3.analog-stereo",
                "bluez_output.AA_BB_CC.a2dp-sink",
                "alsa_output.usb-headset.analog-stereo",
            ]
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn pactl_ausgabe_mit_handles_success_empty_default_and_errors() {
        let ok = super::echt::pactl_ausgabe_mit(|args| match args {
            ["list", "short", "sinks"] => Some(
                "47\talsa_output.speaker\tPipeWire\ts32le 2ch 48000Hz\tIDLE\n\
                 52\tbluez_output.headset\tPipeWire\ts16le 2ch 48000Hz\tRUNNING\n"
                    .to_string(),
            ),
            ["get-default-sink"] => Some("bluez_output.headset\n".to_string()),
            _ => None,
        });
        assert_eq!(
            ok,
            Some((
                vec![
                    "alsa_output.speaker".to_string(),
                    "bluez_output.headset".to_string()
                ],
                Some("bluez_output.headset".to_string()),
            ))
        );

        let ohne_standard = super::echt::pactl_ausgabe_mit(|args| match args {
            ["list", "short", "sinks"] => Some(String::new()),
            ["get-default-sink"] => Some("\n".to_string()),
            _ => None,
        });
        assert_eq!(ohne_standard, Some((vec![], None)));

        let fehler_liste = super::echt::pactl_ausgabe_mit(|args| match args {
            ["list", "short", "sinks"] => None,
            ["get-default-sink"] => Some("bluez_output.headset\n".to_string()),
            _ => None,
        });
        assert_eq!(fehler_liste, None);

        let fehler_standard = super::echt::pactl_ausgabe_mit(|args| match args {
            ["list", "short", "sinks"] => {
                Some("47\talsa_output.speaker\tPipeWire\ts32le 2ch 48000Hz\tIDLE\n".to_string())
            }
            ["get-default-sink"] => None,
            _ => None,
        });
        assert_eq!(fehler_standard, None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_watcher_uses_pactl_for_default_and_handles_transient_errors_and_explicit_choice() {
        let mut letzter_pactl = None;
        let schritte = [
            (
                None,
                Some((
                    vec!["speaker".to_string(), "headset".to_string()],
                    Some("headset".to_string()),
                )),
            ),
            // Transient pactl failure must keep previous snapshot instead of flipping to cpal.
            (None, None),
            // Headset disconnected on PipeWire/PulseAudio.
            (
                None,
                Some((vec!["speaker".to_string()], Some("speaker".to_string()))),
            ),
            // Switching to an explicit ALSA device clears pactl state and reads cpal.
            (Some("alsa-usb"), None),
        ];
        let i = Cell::new(0usize);
        let mut meldungen = Vec::new();
        beobachte_ausgabe_mit(
            || {
                let k = i.get();
                i.set(k + 1);
                let (gewaehlt, pactl) = &schritte[k];
                super::echt::linux_ausgabe_zustand_mit(
                    gewaehlt.map(str::to_string),
                    &mut letzter_pactl,
                    || pactl.clone(),
                    || {
                        (
                            vec!["pipewire".to_string()],
                            Some("Default Audio Device".to_string()),
                        )
                    },
                )
            },
            || meldungen.push(i.get()),
            || i.get() < schritte.len(),
        );
        assert_eq!(meldungen, vec![3]);
        assert!(letzter_pactl.is_none());
    }
}
