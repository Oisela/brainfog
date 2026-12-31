//! Live view (0.9, W1): the tutor watches exactly one chosen source. Diff, crop (40 px margin,
//! at most 1568 px) and pause stability come from `lern_core::blick`, the Boox folder from
//! `lern_core::handschrift`; this only holds the one running session and decodes frames.

use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;

use base64::Engine;
use chrono::{DateTime, Local, SecondsFormat};
use image::{imageops, RgbImage};
use lern_core::blick::{
    self, FilterKonfig, FilterZustand, StabilitaetsFilter, STANDARD_PIXEL_SCHWELLE, STANDARD_RAND,
};
use lern_core::handschrift::{self, Blick, MAX_BYTES};
use lern_core::Vault;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::tutor::blockierend;
use crate::{aktueller_vault, bearbeiten_err, AppState};

/// Screen sources have no sensor noise (the pixel threshold already eats JPEG artifacts), and a
/// pen line is a tiny share of the page: any changed pixel counts, unlike the camera defaults.
const FILTER: FilterKonfig = FilterKonfig {
    pixel_schwelle: STANDARD_PIXEL_SCHWELLE,
    bewegungs_schwelle: f32::MIN_POSITIVE,
    neu_schwelle: 0.0,
    stabile_frames: 3,
};

pub(crate) const KEIN_CAPTURE: &str = "Fremde Fenster und Bildschirm-Ausschnitte kann Brainfog \
     hier noch nicht aufnehmen. Nutze das Schreibblatt oder den Boox-Ordner.";
pub(crate) const KEINE_QUELLE: &str = "Keine Live-Quelle aktiv.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Quelle {
    Fenster,
    Bereich,
    Blatt,
    Boox,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Still,
    Schreibt,
    NeuBereit,
    Pause,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QuelleInfo {
    pub quelle: Quelle,
    pub verfuegbar: bool,
    pub hinweis: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LiveStand {
    pub quelle: Option<Quelle>,
    pub status: Status,
    pub pausiert: bool,
}

/// What the tutor would get now: the new part as PNG (base64) and one line, or only the line.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Blickbild {
    pub png_base64: Option<String>,
    pub zeile: String,
}

pub struct Sitzung {
    quelle: Quelle,
    pausiert: bool,
    status: Status,
    filter: StabilitaetsFilter,
    letzter: Option<RgbImage>,
    gesendet: Option<RgbImage>,
    boox_gesehen: Option<SystemTime>,
    /// The Boox screenshot the last look delivered: the base for the next diff (the log only
    /// learns what the tutor really sent, through `lern-mcp`).
    boox_basis: Option<SystemTime>,
}

static SITZUNG: LazyLock<Mutex<Option<Sitzung>>> = LazyLock::new(|| Mutex::new(None));

fn sitzung() -> std::sync::MutexGuard<'static, Option<Sitzung>> {
    SITZUNG.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn quellen() -> Vec<QuelleInfo> {
    // shortcut: no OS capture yet (PipeWire/portal or xcap need system libraries the CI lacks);
    // window and area answer with KEIN_CAPTURE until a capture backend lands.
    [
        Quelle::Fenster,
        Quelle::Bereich,
        Quelle::Blatt,
        Quelle::Boox,
    ]
    .into_iter()
    .map(|quelle| {
        let verfuegbar = matches!(quelle, Quelle::Blatt | Quelle::Boox);
        QuelleInfo {
            quelle,
            verfuegbar,
            hinweis: (!verfuegbar).then(|| KEIN_CAPTURE.to_string()),
        }
    })
    .collect()
}

fn neuestes_boox(vault: &Vault) -> Result<Option<SystemTime>, String> {
    let ordner = handschrift::ordner(vault).map_err(bearbeiten_err)?;
    let bilder = handschrift::bilder(&ordner).map_err(bearbeiten_err)?;
    Ok(bilder.last().map(|(_, t)| *t))
}

pub fn starten(
    s: &mut Option<Sitzung>,
    quelle: Quelle,
    vault: Option<&Vault>,
) -> Result<LiveStand, String> {
    let boox_gesehen = match quelle {
        Quelle::Fenster | Quelle::Bereich => return Err(KEIN_CAPTURE.into()),
        Quelle::Blatt => None,
        Quelle::Boox => neuestes_boox(vault.ok_or(crate::NO_VAULT)?)?,
    };
    *s = Some(Sitzung {
        quelle,
        pausiert: false,
        status: Status::Still,
        filter: StabilitaetsFilter::neu(FILTER),
        letzter: None,
        gesendet: None,
        boox_gesehen,
        boox_basis: None,
    });
    stand(s, vault)
}

pub fn stand(s: &mut Option<Sitzung>, vault: Option<&Vault>) -> Result<LiveStand, String> {
    let Some(z) = s else {
        return Ok(LiveStand {
            quelle: None,
            status: Status::Still,
            pausiert: false,
        });
    };
    // shortcut: Boox is polled through this call instead of a notify watcher; fine while the
    // strip asks every few seconds, switch to a watcher once the strip runs in its own window.
    if z.quelle == Quelle::Boox && !z.pausiert {
        if let Some(v) = vault {
            let neu = neuestes_boox(v)?;
            z.status = if neu > z.boox_gesehen {
                Status::NeuBereit
            } else {
                Status::Still
            };
        }
    }
    Ok(LiveStand {
        quelle: Some(z.quelle),
        status: if z.pausiert { Status::Pause } else { z.status },
        pausiert: z.pausiert,
    })
}

pub fn pausieren(s: &mut Option<Sitzung>, pausiert: bool) -> Result<LiveStand, String> {
    let z = s.as_mut().ok_or(KEINE_QUELLE)?;
    z.pausiert = pausiert;
    if !pausiert {
        // What happened during the pause is not watched: start the stability count afresh.
        z.status = Status::Still;
        z.filter.zuruecksetzen();
        if let Some(g) = &z.gesendet {
            z.filter.markiere_gesendet(g.clone());
        }
    }
    stand(s, None)
}

fn dekodieren(png_base64: &str) -> Result<RgbImage, String> {
    let b64 = png_base64
        .split_once(";base64,")
        .map_or(png_base64, |(_, b)| b);
    if b64.len() / 4 * 3 > MAX_BYTES + 3 {
        return Err("Das Bild ist größer als 20 MB.".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|_| "Das Bild ist nicht lesbar.".to_string())?;
    blick::dekodieren(&bytes).map_err(bearbeiten_err)
}

/// Takes one frame (from the writing sheet; later from a window stream). `vertikal_drehen` fixes
/// streams that arrive upside down (y-invert on some Wayland drivers).
pub fn frame(
    s: &mut Option<Sitzung>,
    png_base64: &str,
    vertikal_drehen: bool,
) -> Result<LiveStand, String> {
    let z = s.as_mut().ok_or(KEINE_QUELLE)?;
    if z.quelle == Quelle::Boox {
        return Err("Der Boox-Ordner liefert seine Bilder selbst.".into());
    }
    if !z.pausiert {
        let mut bild = dekodieren(png_base64)?;
        if vertikal_drehen {
            imageops::flip_vertical_in_place(&mut bild);
        }
        z.status = match z.filter.pruefen(&bild) {
            FilterZustand::Bewegung { .. } | FilterZustand::Wartet { .. } => Status::Schreibt,
            FilterZustand::Unveraendert { .. } => Status::Still,
            FilterZustand::Bereit { .. } => Status::NeuBereit,
        };
        z.letzter = Some(bild);
    }
    stand(s, None)
}

/// „Jetzt schauen“: the part that is new since the last look, cropped by the core.
pub fn schauen(s: &mut Option<Sitzung>, vault: Option<&Vault>) -> Result<Blickbild, String> {
    let z = s.as_mut().ok_or(KEINE_QUELLE)?;
    if z.pausiert {
        return Err("Pausiert: Brainfog schaut gerade nicht hin.".into());
    }
    let b64 = |png: &[u8]| base64::engine::general_purpose::STANDARD.encode(png);
    if z.quelle == Quelle::Boox {
        let v = vault.ok_or(crate::NO_VAULT)?;
        let jetzt = Local::now().fixed_offset();
        // After a look in this session, diff against what that look showed; before, the core
        // takes the screenshot the tutor got last (log).
        let seit = z
            .boox_basis
            .map(|t| DateTime::<Local>::from(t).to_rfc3339_opts(SecondsFormat::Nanos, false));
        let blick = handschrift::schauen(v, seit.as_deref(), jetzt).map_err(bearbeiten_err)?;
        z.boox_gesehen = neuestes_boox(v)?;
        z.status = Status::Still;
        return Ok(match blick {
            Blick::Bild(a) => {
                z.boox_basis = z.boox_gesehen;
                Blickbild {
                    png_base64: Some(b64(&a.png)),
                    zeile: a.zeile,
                }
            }
            Blick::Nichts(zeile) => Blickbild {
                png_base64: None,
                zeile,
            },
        });
    }
    let letzter = z
        .letzter
        .clone()
        .ok_or("Auf dem Schreibblatt ist noch nichts angekommen.")?;
    let Some(r) = blick::diff_bereich(z.gesendet.as_ref(), &letzter, STANDARD_PIXEL_SCHWELLE)
    else {
        return Ok(Blickbild {
            png_base64: None,
            zeile: "Nichts Neues seit dem letzten Blick.".into(),
        });
    };
    let zeile = blick::bereich_text(z.gesendet.as_ref().map(|_| r), letzter.height());
    let png = blick::als_png(&blick::ausschnitt_1568(&letzter, r, STANDARD_RAND))
        .map_err(bearbeiten_err)?;
    z.filter.markiere_gesendet(letzter.clone());
    z.gesendet = Some(letzter);
    z.status = Status::Still;
    Ok(Blickbild {
        png_base64: Some(b64(&png)),
        zeile: zeile.into(),
    })
}

fn vault_wenn(state: &AppState) -> Option<Vault> {
    aktueller_vault(state).ok()
}

#[tauri::command]
pub async fn liveblick_quellen() -> Vec<QuelleInfo> {
    quellen()
}

// async: Boox lists a folder.
#[tauri::command]
pub async fn liveblick_starten(
    state: State<'_, AppState>,
    quelle: Quelle,
) -> Result<LiveStand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let v = vault_wenn(&state);
        blockierend(move || starten(&mut sitzung(), quelle, v.as_ref())).await
    })
    .await
}

/// Clears any active Liveblick session on vault switch, backup restore, or app exit.
pub(crate) fn stoppen() {
    *sitzung() = None;
}

#[tauri::command]
pub async fn liveblick_stoppen() {
    stoppen();
}

#[tauri::command]
pub async fn liveblick_status(state: State<'_, AppState>) -> Result<LiveStand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let v = vault_wenn(&state);
        blockierend(move || stand(&mut sitzung(), v.as_ref())).await
    })
    .await
}

#[tauri::command]
pub async fn liveblick_pause(
    state: tauri::State<'_, crate::AppState>,
    pausiert: bool,
) -> Result<LiveStand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(sprache, pausieren(&mut sitzung(), pausiert))
}

// Decoding and diffing a full frame takes a moment: off the async worker.
#[tauri::command]
pub async fn liveblick_frame(
    state: tauri::State<'_, crate::AppState>,
    png_base64: String,
    vertikal_drehen: Option<bool>,
) -> Result<LiveStand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(
        sprache,
        blockierend(move || {
            frame(
                &mut sitzung(),
                &png_base64,
                vertikal_drehen.unwrap_or(false),
            )
        })
        .await,
    )
}

#[tauri::command]
pub async fn liveblick_schauen(state: State<'_, AppState>) -> Result<Blickbild, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let v = vault_wenn(&state);
        blockierend(move || schauen(&mut sitzung(), v.as_ref())).await
    })
    .await
}

struct FensterZiel {
    label: &'static str,
    url: &'static str,
    titel: &'static str,
    groesse: (f64, f64),
    min: (f64, f64),
    oben: bool,
}

#[cfg(test)]
fn fenster_ziel(art: &str) -> Result<FensterZiel, String> {
    fenster_ziel_fuer(art, "de")
}

fn fenster_ziel_fuer(art: &str, sprache: &str) -> Result<FensterZiel, String> {
    let en = crate::normalisiere_sprache(sprache) == "en";
    match art {
        "liveblick" => Ok(FensterZiel {
            label: "liveblick",
            url: "index.html#liveblick",
            titel: if en {
                "Brainfog — Live View"
            } else {
                "Brainfog — Live-Blick"
            },
            groesse: (420.0, 460.0),
            min: (320.0, 140.0),
            oben: true,
        }),
        "schreibblatt" => Ok(FensterZiel {
            label: "schreibblatt",
            url: "index.html#schreibblatt",
            titel: if en {
                "Brainfog — Scratchpad"
            } else {
                "Brainfog — Schreibblatt"
            },
            groesse: (760.0, 960.0),
            min: (420.0, 480.0),
            oben: false,
        }),
        _ => Err(crate::ipc_fehler(
            sprache,
            "Unbekanntes Live-Blick-Fenster.",
            "Unknown Live View window.",
        )),
    }
}

/// Event emitted to the `"main"` window when a global Live-Blick shortcut fires.
pub const KUERZEL_EVENT: &str = "liveblick-kuerzel";

/// Maps an exact `Ctrl+Alt+<B|S|M>` shortcut to its Live-Blick action.
pub fn kuerzel_aktion(shortcut: &Shortcut) -> Option<&'static str> {
    if shortcut.mods != (Modifiers::CONTROL | Modifiers::ALT) {
        return None;
    }
    match shortcut.key {
        Code::KeyB => Some("start"),
        Code::KeyS => Some("schauen"),
        Code::KeyM => Some("mikro"),
        _ => None,
    }
}

/// Registers the OS-global Live-Blick shortcuts (`Strg+Alt+B/S/M`) on a best-effort basis so
/// startup never fails on headless CI, pure Wayland, or when another app already owns a combo.
pub fn kuerzel_einrichten(app: &tauri::AppHandle) {
    // shortcut: tauri-plugin-global-shortcut covers X11/Windows/macOS; native Wayland
    // GlobalShortcuts portal (ashpd) is not linked yet, so pure-Wayland sessions fall back to
    // the floating window buttons and keydown handlers.
    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let Some(aktion) = kuerzel_aktion(shortcut) else {
                return;
            };
            let haupt_zeigen = aktion == "start" && sitzung().is_none();
            if haupt_zeigen {
                if let Some(fenster) = app.get_webview_window("main") {
                    let _ = fenster.show();
                    let _ = fenster.unminimize();
                    let _ = fenster.set_focus();
                }
            }
            let _ = app.emit_to("main", KUERZEL_EVENT, aktion);
        })
        .build();
    if let Err(e) = app.plugin(plugin) {
        eprintln!("liveblick: globale Kürzel nicht verfügbar: {e}");
        return;
    }
    let mods = Some(Modifiers::CONTROL | Modifiers::ALT);
    for code in [Code::KeyB, Code::KeyS, Code::KeyM] {
        let sc = Shortcut::new(mods, code);
        if let Err(e) = app.global_shortcut().register(sc) {
            eprintln!("liveblick: Kürzel {sc} nicht registriert: {e}");
        }
    }
}

/// Opens (or focuses) the detached Live-Blick (`"liveblick"`) or Schreibblatt (`"schreibblatt"`) window.
#[tauri::command]
pub async fn liveblick_fenster_oeffnen(app: tauri::AppHandle, art: String) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&app.state::<AppState>());
    let z = fenster_ziel_fuer(art.as_str(), sprache)?;
    if let Some(fenster) = app.get_webview_window(z.label) {
        let _ = fenster.set_title(z.titel);
        let _ = fenster.show();
        let _ = fenster.unminimize();
        let _ = fenster.set_focus();
        return Ok(());
    }
    let mut builder =
        tauri::WebviewWindowBuilder::new(&app, z.label, tauri::WebviewUrl::App(z.url.into()))
            .title(z.titel)
            .inner_size(z.groesse.0, z.groesse.1)
            .min_inner_size(z.min.0, z.min.1);
    if z.oben {
        builder = builder.always_on_top(true);
    }
    builder.build().map_err(|e| {
        crate::ipc_fehler(
            sprache,
            format!("{} öffnen: {e}", z.titel),
            format!("Open {}: {e}", z.titel),
        )
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    fn als_b64(bild: &RgbImage) -> String {
        format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(blick::als_png(bild).unwrap())
        )
    }

    fn blatt(striche: &[(u32, u32)]) -> RgbImage {
        let mut b = RgbImage::from_pixel(200, 300, Rgb([255, 255, 255]));
        for &(x, y) in striche {
            for dx in 0..10 {
                b.put_pixel(x + dx, y, Rgb([0, 0, 0]));
            }
        }
        b
    }

    #[test]
    fn window_and_area_degrade_with_a_german_reason() {
        let q = quellen();
        assert_eq!(q.len(), 4);
        assert!(q.iter().all(|i| i.verfuegbar == i.hinweis.is_none()));
        let mut s = None;
        assert_eq!(
            starten(&mut s, Quelle::Fenster, None).unwrap_err(),
            KEIN_CAPTURE
        );
        assert!(s.is_none());
        assert_eq!(stand(&mut s, None).unwrap().quelle, None);
        assert_eq!(frame(&mut s, "", false).unwrap_err(), KEINE_QUELLE);
    }

    #[test]
    fn sheet_status_runs_writes_then_new_then_still() {
        let mut s = None;
        starten(&mut s, Quelle::Blatt, None).unwrap();
        let a = als_b64(&blatt(&[(10, 10)]));
        let b = als_b64(&blatt(&[(10, 10), (20, 250)]));
        assert_eq!(frame(&mut s, &a, false).unwrap().status, Status::Schreibt);
        assert_eq!(frame(&mut s, &a, false).unwrap().status, Status::Schreibt);
        assert_eq!(frame(&mut s, &a, false).unwrap().status, Status::NeuBereit);

        let erst = schauen(&mut s, None).unwrap();
        assert!(erst.png_base64.is_some());
        assert_eq!(erst.zeile, "ganze Fläche");
        assert_eq!(stand(&mut s, None).unwrap().status, Status::Still);
        assert!(schauen(&mut s, None).unwrap().png_base64.is_none());

        // New line at the bottom: motion, then calm, then only that part is cut out.
        assert_eq!(frame(&mut s, &b, false).unwrap().status, Status::Schreibt);
        frame(&mut s, &b, false).unwrap();
        frame(&mut s, &b, false).unwrap();
        assert_eq!(frame(&mut s, &b, false).unwrap().status, Status::NeuBereit);
        let neu = schauen(&mut s, None).unwrap();
        assert_eq!(neu.zeile, "unterer Bereich");
        let png = base64::engine::general_purpose::STANDARD
            .decode(neu.png_base64.unwrap())
            .unwrap();
        let bild = image::load_from_memory(&png).unwrap();
        // The 10 px stroke plus 40 px margin, clamped at the left edge.
        assert_eq!((bild.width(), bild.height()), (70, 81));
    }

    #[test]
    fn pause_ignores_frames_and_refuses_to_look() {
        let mut s = None;
        starten(&mut s, Quelle::Blatt, None).unwrap();
        let st = pausieren(&mut s, true).unwrap();
        assert_eq!((st.status, st.pausiert), (Status::Pause, true));
        let a = als_b64(&blatt(&[(10, 10)]));
        assert_eq!(frame(&mut s, &a, false).unwrap().status, Status::Pause);
        assert!(schauen(&mut s, None).is_err());
        assert_eq!(pausieren(&mut s, false).unwrap().status, Status::Still);
        assert!(
            schauen(&mut s, None).is_err(),
            "nothing arrived while paused"
        );
    }

    #[test]
    fn flip_turns_an_upside_down_frame() {
        let mut s = None;
        starten(&mut s, Quelle::Blatt, None).unwrap();
        frame(&mut s, &als_b64(&blatt(&[(10, 290)])), true).unwrap();
        let z = s.as_ref().unwrap();
        let l = z.letzter.as_ref().unwrap();
        assert_eq!(l.get_pixel(10, 9), &Rgb([0, 0, 0]));
        assert!(frame(&mut s, "kein bild", false).is_err());
    }

    #[test]
    fn boox_reports_a_new_screenshot_from_the_existing_folder() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let ordner = handschrift::ordner(&vault).unwrap();
        let mut s = None;
        assert!(starten(&mut s, Quelle::Boox, None).is_err());
        starten(&mut s, Quelle::Boox, Some(&vault)).unwrap();
        assert_eq!(stand(&mut s, Some(&vault)).unwrap().status, Status::Still);
        std::fs::create_dir_all(&ordner).unwrap();
        let ablegen = |name: &str, bild: &RgbImage, sek: u64| {
            let p = ordner.join(name);
            std::fs::write(&p, blick::als_png(bild).unwrap()).unwrap();
            // Fixed mtimes: the folder sorts by them, and two quick writes may share one.
            let t = SystemTime::now() - std::time::Duration::from_secs(100 - sek);
            std::fs::File::options()
                .write(true)
                .open(&p)
                .unwrap()
                .set_modified(t)
                .unwrap();
        };
        ablegen("s1.png", &blatt(&[(10, 10)]), 0);
        assert_eq!(
            stand(&mut s, Some(&vault)).unwrap().status,
            Status::NeuBereit
        );
        let b = schauen(&mut s, Some(&vault)).unwrap();
        assert!(b.png_base64.is_some());
        assert!(b.zeile.starts_with("ganze Seite"), "{}", b.zeile);
        assert_eq!(stand(&mut s, Some(&vault)).unwrap().status, Status::Still);
        assert!(frame(&mut s, "", false).is_err());

        // A second screenshot with one new line at the bottom: only that line, not the page.
        ablegen("s2.png", &blatt(&[(10, 10), (20, 250)]), 10);
        assert_eq!(
            stand(&mut s, Some(&vault)).unwrap().status,
            Status::NeuBereit
        );
        let b = schauen(&mut s, Some(&vault)).unwrap();
        assert!(b.zeile.ends_with("unterer Bereich"), "{}", b.zeile);
        assert!(b.png_base64.is_some());
        let leer = schauen(&mut s, Some(&vault)).unwrap();
        assert!(leer.png_base64.is_none(), "{}", leer.zeile);
    }

    #[test]
    fn fenster_ziel_accepts_only_liveblick_and_schreibblatt() {
        let lb = fenster_ziel("liveblick").unwrap();
        assert_eq!(lb.label, "liveblick");
        assert_eq!(lb.url, "index.html#liveblick");
        assert!(lb.oben, "floating strip should stay on top");

        let sb = fenster_ziel("schreibblatt").unwrap();
        assert_eq!(sb.label, "schreibblatt");
        assert_eq!(sb.url, "index.html#schreibblatt");
        assert!(!sb.oben, "writing sheet should not force always-on-top");

        assert!(fenster_ziel("kamera").is_err());
        assert!(fenster_ziel("main").is_err());
        assert!(fenster_ziel("../evil").is_err());
    }

    #[test]
    fn global_shortcut_mapping_handles_only_exact_liveblick_combos() {
        let ca = Some(Modifiers::CONTROL | Modifiers::ALT);
        assert_eq!(
            kuerzel_aktion(&Shortcut::new(ca, Code::KeyB)),
            Some("start")
        );
        assert_eq!(
            kuerzel_aktion(&Shortcut::new(ca, Code::KeyS)),
            Some("schauen")
        );
        assert_eq!(
            kuerzel_aktion(&Shortcut::new(ca, Code::KeyM)),
            Some("mikro")
        );
        assert_eq!(kuerzel_aktion(&Shortcut::new(ca, Code::KeyX)), None);
        assert_eq!(
            kuerzel_aktion(&Shortcut::new(Some(Modifiers::CONTROL), Code::KeyB)),
            None
        );
        assert_eq!(
            kuerzel_aktion(&Shortcut::new(
                Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT),
                Code::KeyS
            )),
            None
        );
        assert_eq!(
            kuerzel_aktion(&Shortcut::new(Some(Modifiers::ALT), Code::KeyM)),
            None
        );
    }

    #[test]
    fn fenster_titel_and_errors_localize_de_and_en() {
        assert_eq!(
            fenster_ziel_fuer("liveblick", "de").unwrap().titel,
            "Brainfog — Live-Blick"
        );
        assert_eq!(
            fenster_ziel_fuer("liveblick", "en").unwrap().titel,
            "Brainfog — Live View"
        );
        assert_eq!(
            fenster_ziel_fuer("schreibblatt", "de").unwrap().titel,
            "Brainfog — Schreibblatt"
        );
        assert_eq!(
            fenster_ziel_fuer("schreibblatt", "en").unwrap().titel,
            "Brainfog — Scratchpad"
        );
        assert_eq!(
            fenster_ziel_fuer("unbekannt", "de").err().unwrap(),
            "Unbekanntes Live-Blick-Fenster."
        );
        assert_eq!(
            fenster_ziel_fuer("unbekannt", "en").err().unwrap(),
            "Unknown Live View window."
        );
    }

    #[test]
    fn stoppen_clears_global_sitzung() {
        starten(&mut sitzung(), Quelle::Blatt, None).unwrap();
        assert!(sitzung().is_some());
        stoppen();
        assert!(sitzung().is_none());
    }
}
