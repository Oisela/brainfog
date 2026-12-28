//! Which microphone and which output the learner picked (Einstellungen › Sprache). The choice is
//! made per device: the webview keeps it in its own storage and hands it over at app start, so
//! it never reaches the vault (device names differ on every machine). Dictation, the live mode and
//! reading aloud open their devices through [`eingang`] and [`ausgang`], so one choice covers all.

use serde::Serialize;

#[cfg(feature = "sprache")]
mod echt {
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use cpal::traits::{DeviceTrait, HostTrait};
    use lern_sprache::geraete::{pegel, testton, waehle};
    use tauri::{Emitter, Manager};

    use crate::lautsprecher::Wiedergabe;
    use crate::mikrofon::SystemMikrofon;
    use crate::sprache::{Aufnahme, Mikrofon};

    /// Tauri event emitted when the active audio output disappears or the system default switches
    /// without a new device appearing (FB3064).
    pub const AUSGABE_GETRENNT_EREIGNIS: &str = "ausgabe-getrennt";
    const AUSGABE_TAKT: Duration = Duration::from_millis(500);

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct AusgabeZustand {
        pub ausgaenge: Vec<String>,
        pub standard: Option<String>,
        pub gewaehlt: Option<String>,
    }

    /// Returns `true` when the active output disappeared or (when using the system default) the
    /// default switched without a new device appearing. Plugging in headphones returns `false`.
    pub fn ausgabe_getrennt(vorher: &AusgabeZustand, nachher: &AusgabeZustand) -> bool {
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
            let neues_geraet = nachher
                .ausgaenge
                .iter()
                .any(|a| !vorher.ausgaenge.contains(a));
            return !neues_geraet;
        }
        false
    }

    pub(crate) fn beobachte_ausgabe_mit(
        mut lese: impl FnMut() -> AusgabeZustand,
        mut bei_trennung: impl FnMut(),
        mut weiter: impl FnMut() -> bool,
    ) {
        let mut vorher = lese();
        while weiter() {
            let nachher = lese();
            if ausgabe_getrennt(&vorher, &nachher) {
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
                beobachte_ausgabe_mit(
                    ausgabe_zustand,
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
}
