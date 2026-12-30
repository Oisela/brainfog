//! Tauri bridge for the physical whiteboard camera tutor (0.9, K1).
//!
//! All projective rectification, white-point normalization, motion/stability filtering,
//! rate/cost guarding, transient preview writing, and text-only metadata logging come
//! directly from `lern_core::blick` (`B0`). Calibration profiles and saved whiteboard
//! photos live strictly under `<vault>/.lern/kamera/` so binary images never enter Vault Git.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use chrono::{DateTime, FixedOffset, Local};
use lern_core::atomic::write_atomic;
use lern_core::blick::{
    self, BlickLogEintrag, BlickQuelle, Ecken, FilterKonfig, FilterZustand, RgbImage,
    StabilitaetsFilter, TaktEntscheidung, TaktKonfig, TaktWaechter, STANDARD_PIXEL_SCHWELLE,
};
use lern_core::handschrift::MAX_KANTE;
use lern_core::slug::slug as slugify;
use lern_core::Vault;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::tutor::blockierend;
use crate::{aktueller_vault, AppState};

const LERN_ORDNER: &str = ".lern";
const KAMERA_ORDNER: &str = "kamera";
const KALIBRIERUNG_DATEI: &str = "kalibrierung.json";
const FOTOS_ORDNER: &str = "fotos";
const JPEG_QUALITAET: u8 = 85;
const MAX_KAMERA_ID_LEN: usize = 200;
/// Cap raw camera frame Base64 payloads before decoding to prevent OOM over IPC.
const MAX_BILD_BASE64_BYTES: usize = 16 * 1024 * 1024;

/// Default normalized 4-corner frame (TL, TR, BR, BL) leaving a calm margin around the edges.
pub const STANDARD_ECKEN: Ecken = [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]];

/// Operational status shown in `KameraPanel`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KameraStatus {
    Aus,
    Bereit,
    Bewegung,
    Neu,
    Gesendet,
}

/// Capture trigger mode chosen by the user.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KameraModus {
    #[default]
    Manuell,
    Auto,
    Live,
}

/// Saved calibration and orientation profile for one camera (normalized `0.0..=1.0` corners).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KameraProfil {
    pub kamera_id: String,
    #[serde(default)]
    pub name: String,
    pub ecken: Ecken,
    #[serde(default)]
    pub kontrast_an: bool,
    #[serde(default)]
    pub drehung_grad: u16,
    #[serde(default)]
    pub spiegeln: bool,
}

/// Calibration snapshot returned to the frontend.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KameraKalibrierungStand {
    pub profil: Option<KameraProfil>,
    pub alle: Vec<KameraProfil>,
}

/// Input payload for `kamera_frame_verarbeiten`.
#[derive(Debug, Clone, Deserialize)]
pub struct FrameAuftrag {
    /// PNG or JPEG frame encoded as base64 (with or without `data:image/...;base64,` prefix).
    pub bild_base64: String,
    /// Four normalized corners `[x, y]` in `0.0..=1.0` (TL, TR, BR, BL).
    pub ecken: Ecken,
    #[serde(default)]
    pub modus: KameraModus,
    #[serde(default)]
    pub kontrast_an: bool,
    #[serde(default)]
    pub drehung_grad: u16,
    #[serde(default)]
    pub spiegeln: bool,
    /// `true` for manual "Jetzt schauen" (bypasses stability wait and rate guard).
    #[serde(default)]
    pub erzwingen: bool,
    /// Optional: persist the rectified whiteboard PNG under `.lern/kamera/fotos/` when this frame is sent.
    #[serde(default)]
    pub als_foto_speichern: bool,
    #[serde(default)]
    pub fach: Option<String>,
}

/// Result returned by `kamera_frame_verarbeiten`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrameErgebnis {
    pub status: KameraStatus,
    pub gesendet: bool,
    pub breite: u32,
    pub hoehe: u32,
    pub diff_anteil: f32,
    pub bereich: String,
    /// Rectified PNG as a `data:image/png;base64,...` URL for privacy preview.
    pub vorschau_data_url: Option<String>,
    /// Rectified JPEG base64 ready for `LiveSender::sende_bild` in Gemini Live mode.
    pub jpeg_base64: Option<String>,
    /// Vault-relative path (under `.lern/kamera/fotos/`) when `als_foto_speichern` was set.
    pub foto_pfad: Option<String>,
    pub hinweis: Option<String>,
    /// `true` when the rectified JPEG was forwarded directly into an active Gemini Live session.
    #[serde(default)]
    pub an_live_gesendet: bool,
}

/// Result returned by `kamera_foto_speichern`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FotoErgebnis {
    /// Vault-relative path under `.lern/kamera/fotos/` (never tracked in Vault Git).
    pub pfad: String,
    pub breite: u32,
    pub hoehe: u32,
}

struct KameraSitzung {
    filter: StabilitaetsFilter,
    waechter: TaktWaechter,
    letztes_entzerrt: Option<RgbImage>,
    letztes_png: Option<Vec<u8>>,
}

impl Default for KameraSitzung {
    fn default() -> Self {
        Self::mit_konfig(FilterKonfig::default(), TaktKonfig::default())
    }
}

impl KameraSitzung {
    fn mit_konfig(filter_konfig: FilterKonfig, takt_konfig: TaktKonfig) -> Self {
        Self {
            filter: StabilitaetsFilter::neu(filter_konfig),
            waechter: TaktWaechter::neu(takt_konfig),
            letztes_entzerrt: None,
            letztes_png: None,
        }
    }

    fn zuruecksetzen(&mut self) {
        self.filter.zuruecksetzen();
        self.letztes_entzerrt = None;
        self.letztes_png = None;
    }
}

/// Shared Tauri state for explicit camera permission, `B0` motion/rate filtering, and the
/// optional Gemini Live JPEG channel.
#[derive(Default)]
pub struct KameraState {
    freigabe: Arc<AtomicBool>,
    sitzung: Arc<Mutex<KameraSitzung>>,
    #[cfg(feature = "sprache")]
    live_bild: Arc<Mutex<Option<tokio::sync::mpsc::Sender<Vec<u8>>>>>,
}

/// Automatically clears the registered Gemini Live image sender when the session ends.
#[cfg(feature = "sprache")]
pub(crate) struct LiveBildWache {
    ziel: Arc<Mutex<Option<tokio::sync::mpsc::Sender<Vec<u8>>>>>,
    tx: tokio::sync::mpsc::Sender<Vec<u8>>,
}

#[cfg(feature = "sprache")]
impl Drop for LiveBildWache {
    fn drop(&mut self) {
        let mut slot = sperre(&self.ziel);
        if slot.as_ref().is_some_and(|akt| akt.same_channel(&self.tx)) {
            *slot = None;
        }
    }
}

impl KameraState {
    /// Revokes camera permission, resets the motion filter/frame cache, and drops any live image
    /// channel on vault switch, backup restore, or app exit.
    pub(crate) fn zuruecksetzen(&self) {
        self.freigabe.store(false, Ordering::SeqCst);
        sperre(&self.sitzung).zuruecksetzen();
        #[cfg(feature = "sprache")]
        {
            *sperre(&self.live_bild) = None;
        }
    }
}

#[cfg(feature = "sprache")]
impl KameraState {
    pub(crate) fn verbinde_live_bild(
        &self,
        tx: tokio::sync::mpsc::Sender<Vec<u8>>,
    ) -> LiveBildWache {
        *sperre(&self.live_bild) = Some(tx.clone());
        LiveBildWache {
            ziel: Arc::clone(&self.live_bild),
            tx,
        }
    }

    pub(crate) fn versuche_live_bild_senden(&self, jpeg_base64: &str) -> bool {
        let tx = sperre(&self.live_bild).clone();
        let Some(tx) = tx else {
            return false;
        };
        let Ok(bytes) = B64.decode(jpeg_base64) else {
            return false;
        };
        tx.try_send(bytes).is_ok()
    }
}

fn sperre<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Allows camera permission requests only for the app's own trusted origins (never external
/// web tiles or untrusted frames).
#[cfg(any(target_os = "linux", test))]
pub(crate) fn ist_vertraute_herkunft(uri: Option<&str>) -> bool {
    let Some(raw) = uri else {
        return false;
    };
    let lower = raw.trim().to_ascii_lowercase();
    for prefix in [
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
        "http://localhost:1420",
        "http://127.0.0.1:1420",
    ] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if rest.is_empty() || rest.starts_with('/') || rest.starts_with('?') {
                return true;
            }
        }
    }
    false
}

/// Policy for WebKitGTK `UserMediaPermissionRequest`: allow video-only camera access strictly
/// when the origin is trusted AND the user explicitly granted camera access in `KameraPanel`.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn darf_kamera_anfrage(
    uri: Option<&str>,
    ist_video: bool,
    ist_audio: bool,
    freigabe: bool,
) -> bool {
    freigabe && ist_video && !ist_audio && ist_vertraute_herkunft(uri)
}

/// Installs the Linux WebKitGTK media-stream and permission-request handler on the main window.
/// Without this, WebKitGTK silently denies `navigator.mediaDevices.getUserMedia`.
#[cfg(target_os = "linux")]
pub fn berechtigung_einrichten(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use tauri::Manager;
    use webkit2gtk::glib::object::Cast;
    use webkit2gtk::{
        DeviceInfoPermissionRequest, PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
        UserMediaPermissionRequestExt, WebViewExt,
    };

    let freigabe = Arc::clone(&window.state::<KameraState>().freigabe);
    window.with_webview(move |platform| {
        let webview = platform.inner();
        if let Some(settings) = webview.settings() {
            settings.set_enable_media_stream(true);
        }
        webview.connect_permission_request(move |view, request| {
            let uri = view.uri().map(|u| u.to_string());
            let erlaubt_flag = freigabe.load(Ordering::SeqCst);
            if let Some(um) = request.downcast_ref::<UserMediaPermissionRequest>() {
                if darf_kamera_anfrage(
                    uri.as_deref(),
                    um.is_for_video_device(),
                    um.is_for_audio_device(),
                    erlaubt_flag,
                ) {
                    request.allow();
                } else {
                    request.deny();
                }
                return true;
            }
            if request
                .downcast_ref::<DeviceInfoPermissionRequest>()
                .is_some()
            {
                if erlaubt_flag && ist_vertraute_herkunft(uri.as_deref()) {
                    request.allow();
                } else {
                    request.deny();
                }
                return true;
            }
            false
        });
    })
}

fn kalibrierung_pfad(vault: &Vault) -> PathBuf {
    vault
        .root()
        .join(LERN_ORDNER)
        .join(KAMERA_ORDNER)
        .join(KALIBRIERUNG_DATEI)
}

fn lade_profile_map(vault: &Vault) -> Result<BTreeMap<String, KameraProfil>, String> {
    let pfad = kalibrierung_pfad(vault);
    let text = match std::fs::read_to_string(&pfad) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(format!("Kamera-Kalibrierung lesen: {e}")),
    };
    serde_json::from_str(&text).map_err(|e| format!("Kamera-Kalibrierung ungültig: {e}"))
}

fn validiere_profil(mut profil: KameraProfil) -> Result<KameraProfil, String> {
    profil.kamera_id = profil.kamera_id.trim().to_string();
    profil.name = profil.name.trim().to_string();
    if profil.kamera_id.is_empty() || profil.kamera_id.len() > MAX_KAMERA_ID_LEN {
        return Err("Ungültige Kamera-Kennung.".into());
    }
    if !matches!(profil.drehung_grad, 0 | 90 | 180 | 270) {
        return Err("Drehung muss 0, 90, 180 oder 270 Grad sein.".into());
    }
    blick::normierte_ecken_zu_pixel(profil.ecken, 1000, 1000).map_err(|e| e.to_string())?;
    Ok(profil)
}

pub(crate) fn kalibrierung_laden_in(
    vault: &Vault,
    kamera_id: Option<&str>,
) -> Result<KameraKalibrierungStand, String> {
    let map = lade_profile_map(vault)?;
    let profil = kamera_id
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .and_then(|id| map.get(id).cloned());
    let alle = map.into_values().collect();
    Ok(KameraKalibrierungStand { profil, alle })
}

pub(crate) fn kalibrierung_speichern_in(
    vault: &Vault,
    profil: KameraProfil,
) -> Result<KameraProfil, String> {
    let sauber = validiere_profil(profil)?;
    let mut map = lade_profile_map(vault)?;
    map.insert(sauber.kamera_id.clone(), sauber.clone());
    let mut text = serde_json::to_string_pretty(&map)
        .map_err(|e| format!("Kamera-Kalibrierung serialisieren: {e}"))?;
    text.push('\n');
    write_atomic(&kalibrierung_pfad(vault), text.as_bytes())
        .map_err(|e| format!("Kamera-Kalibrierung speichern: {e}"))?;
    Ok(sauber)
}

fn base64_bild_dekodieren(eingabe: &str) -> Result<Vec<u8>, String> {
    if eingabe.len() > MAX_BILD_BASE64_BYTES * 2 {
        return Err("Bilddaten überschreiten das Größenlimit (max. 16 MB Base64).".into());
    }
    let text = eingabe.trim();
    let payload = match text.split_once(";base64,") {
        Some((kopf, rest)) if kopf.starts_with("data:image/") => rest,
        _ => text,
    };
    let mut bereinigt = Vec::new();
    for b in payload.bytes() {
        if !b.is_ascii_whitespace() {
            if bereinigt.len() >= MAX_BILD_BASE64_BYTES {
                return Err("Bilddaten überschreiten das Größenlimit (max. 16 MB Base64).".into());
            }
            bereinigt.push(b);
        }
    }
    if bereinigt.is_empty() {
        return Err("Leere Bilddaten erhalten.".into());
    }
    B64.decode(&bereinigt)
        .map_err(|_| "Ungültige Base64-Bilddaten.".into())
}

fn bild_entzerren(
    bild_base64: &str,
    ecken: Ecken,
    kontrast_an: bool,
    drehung_grad: u16,
    spiegeln: bool,
) -> Result<RgbImage, String> {
    let bytes = base64_bild_dekodieren(bild_base64)?;
    let roh = blick::dekodieren(&bytes).map_err(|e| e.to_string())?;
    let (b, h) = roh.dimensions();
    // Rectify on raw-frame corners first, then rotate/mirror the cropped result so saved
    // calibration corners always match the raw feed and stay valid when orientation changes.
    let px_ecken = blick::normierte_ecken_zu_pixel(ecken, b, h).map_err(|e| e.to_string())?;
    let (ziel_b, ziel_h) = blick::zielgroesse(px_ecken, MAX_KANTE).map_err(|e| e.to_string())?;
    let entzerrt = blick::entzerren(&roh, px_ecken, ziel_b, ziel_h).map_err(|e| e.to_string())?;
    let ausgerichtet =
        blick::transformieren(entzerrt, drehung_grad, spiegeln).map_err(|e| e.to_string())?;
    Ok(if kontrast_an {
        blick::weissabgleich(&ausgerichtet)
    } else {
        ausgerichtet
    })
}

fn relativer_pfad(vault: &Vault, voll: &Path) -> String {
    voll.strip_prefix(vault.root())
        .unwrap_or(voll)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Saves a rectified whiteboard PNG under `<vault>/.lern/kamera/fotos/` so photos never
/// pollute Vault Git.
pub(crate) fn foto_ablegen(
    vault: &Vault,
    png_bytes: &[u8],
    fach: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<String, String> {
    let mut ordner = vault
        .root()
        .join(LERN_ORDNER)
        .join(KAMERA_ORDNER)
        .join(FOTOS_ORDNER);
    if let Some(f) = fach.map(str::trim).filter(|s| !s.is_empty()) {
        let sauber = slugify(f);
        if !sauber.is_empty() {
            ordner = ordner.join(sauber);
        }
    }
    let stempel = jetzt.format("%Y%m%d-%H%M%S-%3f");
    let mut pfad = ordner.join(format!("whiteboard-{stempel}.png"));
    let mut idx = 1u32;
    while pfad.exists() {
        pfad = ordner.join(format!("whiteboard-{stempel}-{idx}.png"));
        idx = idx.saturating_add(1);
    }
    write_atomic(&pfad, png_bytes).map_err(|e| format!("Whiteboard-Foto speichern: {e}"))?;
    Ok(relativer_pfad(vault, &pfad))
}

fn blick_metadaten_loggen(
    vault: &Vault,
    breite: u32,
    hoehe: u32,
    diff_anteil: f32,
    bereich: &str,
    jetzt: DateTime<FixedOffset>,
) {
    // Logging requires a configured device name; never fail a live capture if unset.
    if vault.device().ok().flatten().is_none() {
        return;
    }
    let eintrag = BlickLogEintrag {
        quelle: BlickQuelle::Kamera,
        bereich: bereich.to_string(),
        breite,
        hoehe,
        diff_anteil,
        kosten_usd: None,
    };
    let _ = blick::loggen(vault, &eintrag, jetzt);
}

fn verarbeite_frame(
    vault: &Vault,
    sitzung: &mut KameraSitzung,
    auftrag: FrameAuftrag,
    jetzt: DateTime<FixedOffset>,
) -> Result<FrameErgebnis, String> {
    let entzerrt = bild_entzerren(
        &auftrag.bild_base64,
        auftrag.ecken,
        auftrag.kontrast_an,
        auftrag.drehung_grad,
        auftrag.spiegeln,
    )?;
    let (breite, hoehe) = entzerrt.dimensions();

    if auftrag.erzwingen {
        let diff_anteil = sitzung
            .letztes_entzerrt
            .as_ref()
            .map(|alt| blick::diff_anteil(alt, &entzerrt, STANDARD_PIXEL_SCHWELLE))
            .unwrap_or(1.0);
        let bereich_rect = blick::diff_bereich(
            sitzung.letztes_entzerrt.as_ref(),
            &entzerrt,
            STANDARD_PIXEL_SCHWELLE,
        );
        let bereich = blick::bereich_text(bereich_rect, hoehe).to_string();
        let png = blick::als_png(&entzerrt).map_err(|e| e.to_string())?;
        let jpeg = blick::als_jpeg(&entzerrt, JPEG_QUALITAET).map_err(|e| e.to_string())?;
        blick::vorschau_speichern(vault, &png).map_err(|e| e.to_string())?;
        blick_metadaten_loggen(vault, breite, hoehe, diff_anteil, &bereich, jetzt);
        let foto_pfad = if auftrag.als_foto_speichern {
            Some(foto_ablegen(vault, &png, auftrag.fach.as_deref(), jetzt)?)
        } else {
            None
        };
        sitzung.filter.markiere_gesendet(entzerrt.clone());
        sitzung.waechter.verbuchen(jetzt, 0.0);
        sitzung.letztes_entzerrt = Some(entzerrt);
        sitzung.letztes_png = Some(png.clone());

        return Ok(FrameErgebnis {
            status: KameraStatus::Gesendet,
            gesendet: true,
            breite,
            hoehe,
            diff_anteil,
            bereich,
            vorschau_data_url: Some(format!("data:image/png;base64,{}", B64.encode(&png))),
            jpeg_base64: Some(B64.encode(&jpeg)),
            foto_pfad,
            hinweis: None,
            an_live_gesendet: false,
        });
    }

    match sitzung.filter.pruefen(&entzerrt) {
        FilterZustand::Bewegung { diff } => Ok(FrameErgebnis {
            status: KameraStatus::Bewegung,
            gesendet: false,
            breite,
            hoehe,
            diff_anteil: diff,
            bereich: "Bewegung".into(),
            vorschau_data_url: None,
            jpeg_base64: None,
            foto_pfad: None,
            hinweis: Some("Bewegung erkannt – warte auf ruhiges Bild.".into()),
            an_live_gesendet: false,
        }),
        FilterZustand::Wartet { ruhig_seit, noetig } => Ok(FrameErgebnis {
            status: KameraStatus::Bewegung,
            gesendet: false,
            breite,
            hoehe,
            diff_anteil: 0.0,
            bereich: "Beruhigt sich".into(),
            vorschau_data_url: None,
            jpeg_base64: None,
            foto_pfad: None,
            hinweis: Some(format!("Warte auf Ruhe ({ruhig_seit}/{noetig}) …")),
            an_live_gesendet: false,
        }),
        FilterZustand::Unveraendert { diff } => Ok(FrameErgebnis {
            status: KameraStatus::Bereit,
            gesendet: false,
            breite,
            hoehe,
            diff_anteil: diff,
            bereich: "unverändert".into(),
            vorschau_data_url: None,
            jpeg_base64: None,
            foto_pfad: None,
            hinweis: None,
            an_live_gesendet: false,
        }),
        FilterZustand::Bereit { diff, bereich } => {
            let bereich_label = blick::bereich_text(bereich, hoehe).to_string();
            if auftrag.modus == KameraModus::Manuell {
                return Ok(FrameErgebnis {
                    status: KameraStatus::Neu,
                    gesendet: false,
                    breite,
                    hoehe,
                    diff_anteil: diff,
                    bereich: bereich_label,
                    vorschau_data_url: None,
                    jpeg_base64: None,
                    foto_pfad: None,
                    hinweis: Some("Neues erkannt – klicke „Jetzt schauen“ zum Senden.".into()),
                    an_live_gesendet: false,
                });
            }
            match sitzung.waechter.pruefen(jetzt, 0.0) {
                TaktEntscheidung::Erlaubt => {
                    let png = blick::als_png(&entzerrt).map_err(|e| e.to_string())?;
                    let jpeg =
                        blick::als_jpeg(&entzerrt, JPEG_QUALITAET).map_err(|e| e.to_string())?;
                    blick::vorschau_speichern(vault, &png).map_err(|e| e.to_string())?;
                    blick_metadaten_loggen(vault, breite, hoehe, diff, &bereich_label, jetzt);
                    let foto_pfad = if auftrag.als_foto_speichern {
                        Some(foto_ablegen(vault, &png, auftrag.fach.as_deref(), jetzt)?)
                    } else {
                        None
                    };
                    sitzung.filter.markiere_gesendet(entzerrt.clone());
                    sitzung.waechter.verbuchen(jetzt, 0.0);
                    sitzung.letztes_entzerrt = Some(entzerrt);
                    sitzung.letztes_png = Some(png.clone());

                    Ok(FrameErgebnis {
                        status: KameraStatus::Gesendet,
                        gesendet: true,
                        breite,
                        hoehe,
                        diff_anteil: diff,
                        bereich: bereich_label,
                        vorschau_data_url: Some(format!(
                            "data:image/png;base64,{}",
                            B64.encode(&png)
                        )),
                        jpeg_base64: Some(B64.encode(&jpeg)),
                        foto_pfad,
                        hinweis: None,
                        an_live_gesendet: false,
                    })
                }
                TaktEntscheidung::ZuFrueh { warte_s } => Ok(FrameErgebnis {
                    status: KameraStatus::Neu,
                    gesendet: false,
                    breite,
                    hoehe,
                    diff_anteil: diff,
                    bereich: bereich_label,
                    vorschau_data_url: None,
                    jpeg_base64: None,
                    foto_pfad: None,
                    hinweis: Some(format!(
                        "Neues erkannt – nächster automatischer Blick in {warte_s} s."
                    )),
                    an_live_gesendet: false,
                }),
                TaktEntscheidung::StundenlimitErreicht { max, .. } => Ok(FrameErgebnis {
                    status: KameraStatus::Neu,
                    gesendet: false,
                    breite,
                    hoehe,
                    diff_anteil: diff,
                    bereich: bereich_label,
                    vorschau_data_url: None,
                    jpeg_base64: None,
                    foto_pfad: None,
                    hinweis: Some(format!(
                        "Stundenlimit ({max} Bilder) erreicht – nutze „Jetzt schauen“."
                    )),
                    an_live_gesendet: false,
                }),
                TaktEntscheidung::KostenlimitErreicht { .. } => Ok(FrameErgebnis {
                    status: KameraStatus::Neu,
                    gesendet: false,
                    breite,
                    hoehe,
                    diff_anteil: diff,
                    bereich: bereich_label,
                    vorschau_data_url: None,
                    jpeg_base64: None,
                    foto_pfad: None,
                    hinweis: Some("Sitzungslimit erreicht – nutze „Jetzt schauen“.".into()),
                    an_live_gesendet: false,
                }),
            }
        }
    }
}

/// Explicitly turns WebKitGTK camera permission on/off from a user action.
#[tauri::command]
pub async fn kamera_freigabe_setzen(
    state: State<'_, KameraState>,
    erlaubt: bool,
) -> Result<bool, String> {
    state.freigabe.store(erlaubt, Ordering::SeqCst);
    if !erlaubt {
        sperre(&state.sitzung).zuruecksetzen();
    }
    Ok(erlaubt)
}

/// Loads saved 4-corner calibration profiles (optionally selecting one `kamera_id`).
#[tauri::command]
pub async fn kamera_kalibrierung_laden(
    app_state: State<'_, AppState>,
    kamera_id: Option<String>,
) -> Result<KameraKalibrierungStand, String> {
    let sprache = crate::aktuelle_sprache(&app_state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&app_state)?;
        blockierend(move || kalibrierung_laden_in(&vault, kamera_id.as_deref())).await
    })
    .await
}

/// Validates and atomically saves one camera's 4-corner calibration under `.lern/kamera/`.
#[tauri::command]
pub async fn kamera_kalibrierung_speichern(
    app_state: State<'_, AppState>,
    profil: KameraProfil,
) -> Result<KameraProfil, String> {
    let sprache = crate::aktuelle_sprache(&app_state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&app_state)?;
        blockierend(move || kalibrierung_speichern_in(&vault, profil)).await
    })
    .await
}

/// Rectifies one camera frame via `B0` homography, checks motion/stability and rate limits,
/// updates `.lern/blick/zuletzt.png`, and optionally saves a whiteboard photo under `.lern/`.
#[tauri::command]
pub async fn kamera_frame_verarbeiten(
    app_state: State<'_, AppState>,
    state: State<'_, KameraState>,
    auftrag: FrameAuftrag,
) -> Result<FrameErgebnis, String> {
    let sprache = crate::aktuelle_sprache(&app_state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&app_state)?;
        let sitzung = Arc::clone(&state.sitzung);
        let jetzt = Local::now().fixed_offset();
        #[allow(unused_mut)]
        let mut ergebnis = blockierend(move || {
            let mut guard = sperre(&sitzung);
            verarbeite_frame(&vault, &mut guard, auftrag, jetzt)
        })
        .await?;
        #[cfg(feature = "sprache")]
        if ergebnis.gesendet {
            if let Some(ref jpeg) = ergebnis.jpeg_base64 {
                ergebnis.an_live_gesendet = state.versuche_live_bild_senden(jpeg);
            }
        }
        Ok(ergebnis)
    })
    .await
}

struct FotoAuftrag {
    bild_base64: Option<String>,
    ecken: Option<Ecken>,
    kontrast_an: Option<bool>,
    drehung_grad: Option<u16>,
    spiegeln: Option<bool>,
    fach: Option<String>,
}

fn foto_speichern_in(
    vault: &Vault,
    sitzung: &Mutex<KameraSitzung>,
    auftrag: FotoAuftrag,
    jetzt: DateTime<FixedOffset>,
) -> Result<FotoErgebnis, String> {
    let (png, breite, hoehe) = match auftrag.bild_base64 {
        Some(ref b64) if !b64.trim().is_empty() => {
            let bild = bild_entzerren(
                b64,
                auftrag.ecken.unwrap_or(STANDARD_ECKEN),
                auftrag.kontrast_an.unwrap_or(false),
                auftrag.drehung_grad.unwrap_or(0),
                auftrag.spiegeln.unwrap_or(false),
            )?;
            let (b, h) = bild.dimensions();
            let bytes = blick::als_png(&bild).map_err(|e| e.to_string())?;
            (bytes, b, h)
        }
        _ => {
            let guard = sperre(sitzung);
            let bild = guard
                .letztes_entzerrt
                .as_ref()
                .ok_or("Noch kein Whiteboard-Bild zum Speichern vorhanden.")?;
            let bytes = match &guard.letztes_png {
                Some(p) => p.clone(),
                None => blick::als_png(bild).map_err(|e| e.to_string())?,
            };
            let (b, h) = bild.dimensions();
            (bytes, b, h)
        }
    };
    let pfad = foto_ablegen(vault, &png, auftrag.fach.as_deref(), jetzt)?;
    Ok(FotoErgebnis {
        pfad,
        breite,
        hoehe,
    })
}

/// Saves either the last rectified frame or a freshly rectified frame as PNG under
/// `<vault>/.lern/kamera/fotos/` (never inside Vault Git).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn kamera_foto_speichern(
    app_state: State<'_, AppState>,
    state: State<'_, KameraState>,
    bild_base64: Option<String>,
    ecken: Option<Ecken>,
    kontrast_an: Option<bool>,
    drehung_grad: Option<u16>,
    spiegeln: Option<bool>,
    fach: Option<String>,
) -> Result<FotoErgebnis, String> {
    let sprache = crate::aktuelle_sprache(&app_state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&app_state)?;
        let sitzung = Arc::clone(&state.sitzung);
        let jetzt = Local::now().fixed_offset();
        let auftrag = FotoAuftrag {
            bild_base64,
            ecken,
            kontrast_an,
            drehung_grad,
            spiegeln,
            fach,
        };
        blockierend(move || foto_speichern_in(&vault, &sitzung, auftrag, jetzt)).await
    })
    .await
}

/// Resets the motion/stability baseline (e.g. after switching camera or changing corners).
#[tauri::command]
pub async fn kamera_filter_zuruecksetzen(state: State<'_, KameraState>) -> Result<(), String> {
    sperre(&state.sitzung).zuruecksetzen();
    Ok(())
}

pub(crate) fn fenster_titel(sprache: &str) -> &'static str {
    if crate::normalisiere_sprache(sprache) == "en" {
        "Brainfog — Whiteboard Camera"
    } else {
        "Brainfog — Whiteboard-Kamera"
    }
}

/// Opens (or focuses) the detached `"kamera"` window loading `index.html#kamera`.
/// Creating it here ensures Linux WebKitGTK installs the camera permission handler on it too.
#[tauri::command]
pub async fn kamera_fenster_oeffnen(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let sprache = crate::aktuelle_sprache(&app.state::<AppState>());
    if let Some(fenster) = app.get_webview_window("kamera") {
        let _ = fenster.set_title(fenster_titel(sprache));
        let _ = fenster.show();
        let _ = fenster.unminimize();
        let _ = fenster.set_focus();
        return Ok(());
    }
    let _fenster = tauri::WebviewWindowBuilder::new(
        &app,
        "kamera",
        tauri::WebviewUrl::App("index.html#kamera".into()),
    )
    .title(fenster_titel(sprache))
    .inner_size(520.0, 640.0)
    .min_inner_size(360.0, 420.0)
    .build()
    .map_err(|e| {
        crate::ipc_fehler(
            sprache,
            format!("Kamera-Fenster öffnen: {e}"),
            format!("Open camera window: {e}"),
        )
    })?;
    #[cfg(target_os = "linux")]
    berechtigung_einrichten(&_fenster).map_err(|e| {
        crate::ipc_fehler(
            sprache,
            format!("Kamera-Berechtigung: {e}"),
            format!("Camera permission: {e}"),
        )
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    fn zeit(rfc: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(rfc).unwrap()
    }

    fn rechteck_malen(bild: &mut RgbImage, x: u32, y: u32, b: u32, h: u32, farbe: [u8; 3]) {
        for yy in y..(y + h).min(bild.height()) {
            for xx in x..(x + b).min(bild.width()) {
                bild.get_pixel_mut(xx, yy).0 = farbe;
            }
        }
    }

    fn png_base64(bild: &RgbImage) -> String {
        let bytes = blick::als_png(bild).unwrap();
        format!("data:image/png;base64,{}", B64.encode(bytes))
    }

    fn test_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        (dir, vault)
    }

    #[test]
    fn kalibrierung_roundtrips_per_camera_in_local_dir_and_validates_corners() {
        let (_dir, vault) = test_vault();
        let leer = kalibrierung_laden_in(&vault, Some("cam-1")).unwrap();
        assert!(leer.profil.is_none());
        assert!(leer.alle.is_empty());

        let profil1 = KameraProfil {
            kamera_id: "cam-usb-1".into(),
            name: "USB Whiteboard".into(),
            ecken: [[0.1, 0.12], [0.88, 0.1], [0.92, 0.9], [0.06, 0.88]],
            kontrast_an: true,
            drehung_grad: 90,
            spiegeln: false,
        };
        let profil2 = KameraProfil {
            kamera_id: "cam-phone".into(),
            name: "Handy".into(),
            ecken: STANDARD_ECKEN,
            kontrast_an: false,
            drehung_grad: 0,
            spiegeln: true,
        };
        kalibrierung_speichern_in(&vault, profil1.clone()).unwrap();
        kalibrierung_speichern_in(&vault, profil2.clone()).unwrap();

        let geladen = kalibrierung_laden_in(&vault, Some("cam-usb-1")).unwrap();
        assert_eq!(geladen.profil.as_ref(), Some(&profil1));
        assert_eq!(geladen.alle.len(), 2);

        // Must live under `.lern/` so Git never tracks device-local camera profiles.
        let datei = kalibrierung_pfad(&vault);
        assert!(datei.starts_with(vault.root().join(".lern")));
        assert!(datei.is_file());

        // Crossed corners and invalid rotation must be rejected.
        let ungueltig = KameraProfil {
            ecken: [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]],
            ..profil1.clone()
        };
        assert!(kalibrierung_speichern_in(&vault, ungueltig).is_err());

        let falsche_drehung = KameraProfil {
            drehung_grad: 45,
            ..profil1
        };
        assert!(kalibrierung_speichern_in(&vault, falsche_drehung).is_err());
    }

    #[test]
    fn frame_verarbeiten_rectifies_checks_stability_rate_limit_and_saves_photo_outside_git() {
        let (_dir, vault) = test_vault();
        let mut sitzung = KameraSitzung::mit_konfig(
            FilterKonfig {
                pixel_schwelle: 32,
                bewegungs_schwelle: 0.01,
                neu_schwelle: 0.02,
                stabile_frames: 2,
            },
            TaktKonfig {
                mindestabstand_s: 15,
                max_pro_stunde: 60,
                max_kosten_usd: Some(1.0),
            },
        );
        let t0 = zeit("2026-12-19T10:00:00+01:00");
        let ecken: Ecken = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];

        let mut leer_brett = RgbImage::new(100, 100);
        rechteck_malen(&mut leer_brett, 0, 0, 100, 100, [245, 245, 245]);

        let auftrag =
            |bild: &RgbImage, modus: KameraModus, erzwingen: bool, foto: bool| FrameAuftrag {
                bild_base64: png_base64(bild),
                ecken,
                modus,
                kontrast_an: true,
                drehung_grad: 0,
                spiegeln: false,
                erzwingen,
                als_foto_speichern: foto,
                fach: Some("Optik".into()),
            };

        // 1st calm frame waits for stability (1/2) -> status Bewegung, not sent.
        let r1 = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&leer_brett, KameraModus::Auto, false, false),
            t0,
        )
        .unwrap();
        assert_eq!(r1.status, KameraStatus::Bewegung);
        assert!(!r1.gesendet);

        // 2nd identical calm frame reaches stability -> Auto mode sends it.
        let r2 = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&leer_brett, KameraModus::Auto, false, false),
            t0 + Duration::seconds(2),
        )
        .unwrap();
        assert_eq!(r2.status, KameraStatus::Gesendet);
        assert!(r2.gesendet);
        assert!(r2
            .vorschau_data_url
            .as_deref()
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert!(r2.jpeg_base64.is_some());
        assert!(vault.root().join(".lern/blick/zuletzt.png").is_file());

        // Same frame again with als_foto_speichern=true -> Bereit (unchanged), nothing sent or saved.
        let r3 = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&leer_brett, KameraModus::Auto, false, true),
            t0 + Duration::seconds(4),
        )
        .unwrap();
        assert_eq!(r3.status, KameraStatus::Bereit);
        assert!(!r3.gesendet);
        assert!(r3.foto_pfad.is_none());

        // Moving hand enters frame -> Bewegung, nothing sent.
        let mut hand = leer_brett.clone();
        rechteck_malen(&mut hand, 20, 20, 40, 40, [30, 30, 30]);
        let r_hand = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&hand, KameraModus::Auto, false, false),
            t0 + Duration::seconds(5),
        )
        .unwrap();
        assert_eq!(r_hand.status, KameraStatus::Bewegung);
        assert!(!r_hand.gesendet);

        // Hand leaves, new formula stays -> after 2 calm frames inside 15s rate window -> Neu (wait).
        let mut formel = leer_brett.clone();
        rechteck_malen(&mut formel, 25, 60, 40, 15, [15, 25, 190]);
        let _ = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&formel, KameraModus::Auto, false, false),
            t0 + Duration::seconds(6),
        )
        .unwrap();
        let _ = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&formel, KameraModus::Auto, false, false),
            t0 + Duration::seconds(7),
        )
        .unwrap();
        let r_rate = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&formel, KameraModus::Auto, false, false),
            t0 + Duration::seconds(8),
        )
        .unwrap();
        assert_eq!(r_rate.status, KameraStatus::Neu);
        assert!(!r_rate.gesendet);
        assert!(r_rate
            .hinweis
            .as_deref()
            .unwrap()
            .contains("nächster automatischer Blick"));

        // Manual "Jetzt schauen" with photo save -> Gesendet + PNG stored under .lern/kamera/fotos/optik/.
        let r_force = verarbeite_frame(
            &vault,
            &mut sitzung,
            auftrag(&formel, KameraModus::Manuell, true, true),
            t0 + Duration::seconds(9),
        )
        .unwrap();
        assert_eq!(r_force.status, KameraStatus::Gesendet);
        assert!(r_force.gesendet);
        let foto_rel = r_force.foto_pfad.unwrap();
        assert!(
            foto_rel.starts_with(".lern/kamera/fotos/optik/whiteboard-"),
            "{foto_rel}"
        );
        assert!(vault.root().join(&foto_rel).is_file());
    }

    #[test]
    fn webkit_permission_policy_allows_only_trusted_origin_with_explicit_grant() {
        assert!(ist_vertraute_herkunft(Some("tauri://localhost/index.html")));
        assert!(ist_vertraute_herkunft(Some("http://tauri.localhost/")));
        assert!(ist_vertraute_herkunft(Some("https://tauri.localhost")));
        assert!(ist_vertraute_herkunft(Some("http://localhost:1420/")));

        assert!(!ist_vertraute_herkunft(None));
        assert!(!ist_vertraute_herkunft(Some("https://example.com")));
        assert!(!ist_vertraute_herkunft(Some(
            "http://tauri.localhost.evil.test/"
        )));

        assert!(darf_kamera_anfrage(
            Some("tauri://localhost/"),
            true,
            false,
            true
        ));
        // Must deny when user has not explicitly enabled camera.
        assert!(!darf_kamera_anfrage(
            Some("tauri://localhost/"),
            true,
            false,
            false
        ));
        // Must deny audio requests through the camera handler.
        assert!(!darf_kamera_anfrage(
            Some("tauri://localhost/"),
            true,
            true,
            true
        ));
        assert!(!darf_kamera_anfrage(
            Some("https://example.com"),
            true,
            false,
            true
        ));
    }

    #[test]
    fn bild_entzerren_crops_raw_corners_before_rotation_and_mirror() {
        // Place a red marker in the top-left quadrant of the raw frame (blue dot in its top-left corner).
        let mut roh = RgbImage::new(100, 100);
        rechteck_malen(&mut roh, 0, 0, 100, 100, [250, 250, 250]);
        rechteck_malen(&mut roh, 0, 0, 50, 50, [220, 30, 30]);
        rechteck_malen(&mut roh, 0, 0, 16, 16, [20, 40, 230]);

        let ecken_tl: Ecken = [[0.0, 0.0], [0.49, 0.0], [0.49, 0.49], [0.0, 0.49]];
        let b64 = png_base64(&roh);

        // Rotating 180° must still crop the raw top-left red quadrant (not the white bottom-right!)
        // and place the blue corner at bottom-right of the rectified result.
        let gedreht = bild_entzerren(&b64, ecken_tl, false, 180, false).unwrap();
        let (b, h) = gedreht.dimensions();
        let mitte = gedreht.get_pixel(b / 2, h / 2).0;
        assert!(
            mitte[0] > 180 && mitte[1] < 80 && mitte[2] < 80,
            "expected red crop center, got {mitte:?}"
        );
        let unten_rechts = gedreht.get_pixel(b - 4, h - 4).0;
        assert!(
            unten_rechts[2] > 180 && unten_rechts[0] < 80,
            "expected rotated blue marker at bottom-right, got {unten_rechts:?}"
        );

        // Mirroring horizontally must also crop raw top-left first and place the blue marker at top-right.
        let gespiegelt = bild_entzerren(&b64, ecken_tl, false, 0, true).unwrap();
        let (sb, _) = gespiegelt.dimensions();
        let oben_rechts = gespiegelt.get_pixel(sb - 4, 4).0;
        assert!(
            oben_rechts[2] > 180 && oben_rechts[0] < 80,
            "expected mirrored blue marker at top-right, got {oben_rechts:?}"
        );
    }

    #[test]
    fn foto_speichern_uses_cached_last_frame_or_fails_when_empty() {
        let (_dir, vault) = test_vault();
        let sitzung = Mutex::new(KameraSitzung::default());
        let t0 = zeit("2026-12-19T11:00:00+01:00");

        // Without bild_base64 and before any frame was processed, saving must fail clearly.
        let leer_fehler = foto_speichern_in(
            &vault,
            &sitzung,
            FotoAuftrag {
                bild_base64: None,
                ecken: None,
                kontrast_an: None,
                drehung_grad: None,
                spiegeln: None,
                fach: Some("Mechanik".into()),
            },
            t0,
        )
        .unwrap_err();
        assert!(leer_fehler.contains("Noch kein Whiteboard-Bild"));

        // Process one forced frame so the session caches the last rectified PNG.
        let mut bild = RgbImage::new(80, 60);
        rechteck_malen(&mut bild, 0, 0, 80, 60, [240, 240, 240]);
        rechteck_malen(&mut bild, 10, 10, 30, 20, [20, 30, 180]);
        let gesendet = {
            let mut guard = sperre(&sitzung);
            verarbeite_frame(
                &vault,
                &mut guard,
                FrameAuftrag {
                    bild_base64: png_base64(&bild),
                    ecken: STANDARD_ECKEN,
                    modus: KameraModus::Manuell,
                    kontrast_an: false,
                    drehung_grad: 0,
                    spiegeln: false,
                    erzwingen: true,
                    als_foto_speichern: false,
                    fach: Some("Mechanik".into()),
                },
                t0,
            )
            .unwrap()
        };

        // Saving without bild_base64 now persists the cached rectified frame under .lern/kamera/fotos/.
        let gespeichert = foto_speichern_in(
            &vault,
            &sitzung,
            FotoAuftrag {
                bild_base64: None,
                ecken: None,
                kontrast_an: None,
                drehung_grad: None,
                spiegeln: None,
                fach: Some("Mechanik".into()),
            },
            t0 + Duration::seconds(1),
        )
        .unwrap();
        assert_eq!(gespeichert.breite, gesendet.breite);
        assert_eq!(gespeichert.hoehe, gesendet.hoehe);
        assert!(gespeichert
            .pfad
            .starts_with(".lern/kamera/fotos/mechanik/whiteboard-"));
        assert!(vault.root().join(&gespeichert.pfad).is_file());
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn live_bild_kanal_sendet_jpeg_und_trennt_beim_drop() {
        let state = KameraState::default();
        let b64 = B64.encode(b"\xff\xd8\xff\xe0test-jpeg");
        assert!(!state.versuche_live_bild_senden(&b64));

        let (tx, mut rx) = tokio::sync::mpsc::channel(2);
        let wache = state.verbinde_live_bild(tx);
        assert!(state.versuche_live_bild_senden(&b64));
        assert_eq!(rx.try_recv().unwrap(), b"\xff\xd8\xff\xe0test-jpeg");

        drop(wache);
        assert!(!state.versuche_live_bild_senden(&b64));

        // Dropping an older guard must not clear a newer session's sender.
        let (tx_alt, mut rx_alt) = tokio::sync::mpsc::channel(2);
        let wache_alt = state.verbinde_live_bild(tx_alt);
        let (tx_neu, mut rx_neu) = tokio::sync::mpsc::channel(2);
        let wache_neu = state.verbinde_live_bild(tx_neu);
        drop(wache_alt);
        assert!(state.versuche_live_bild_senden(&b64));
        assert!(rx_alt.try_recv().is_err());
        assert_eq!(rx_neu.try_recv().unwrap(), b"\xff\xd8\xff\xe0test-jpeg");
        drop(wache_neu);
        assert!(!state.versuche_live_bild_senden(&b64));
    }

    #[test]
    fn base64_bild_dekodieren_rejects_oversized_and_empty_inputs_before_decode() {
        assert!(base64_bild_dekodieren("   ").is_err());
        assert_eq!(base64_bild_dekodieren("AQID").unwrap(), vec![1, 2, 3]);
        assert_eq!(
            base64_bild_dekodieren("data:image/png;base64, AQ\nID").unwrap(),
            vec![1, 2, 3]
        );
        let zu_gross = "A".repeat(MAX_BILD_BASE64_BYTES + 1);
        assert!(base64_bild_dekodieren(&zu_gross)
            .unwrap_err()
            .contains("Größenlimit"));
        let mit_prefix = format!("data:image/png;base64,{zu_gross}");
        assert!(base64_bild_dekodieren(&mit_prefix)
            .unwrap_err()
            .contains("Größenlimit"));
        let nur_leer = " ".repeat(MAX_BILD_BASE64_BYTES * 2 + 1);
        assert!(base64_bild_dekodieren(&nur_leer)
            .unwrap_err()
            .contains("Größenlimit"));
    }

    #[test]
    fn fenster_titel_localizes_de_and_en() {
        assert_eq!(fenster_titel("de"), "Brainfog — Whiteboard-Kamera");
        assert_eq!(fenster_titel("en"), "Brainfog — Whiteboard Camera");
        assert_eq!(fenster_titel("en-US"), "Brainfog — Whiteboard Camera");
        assert_eq!(fenster_titel(""), "Brainfog — Whiteboard-Kamera");
    }

    #[test]
    fn kamera_state_zuruecksetzen_clears_permission_cache_and_live_channel() {
        let state = KameraState::default();
        state.freigabe.store(true, Ordering::SeqCst);
        sperre(&state.sitzung).letztes_png = Some(vec![1, 2, 3]);
        #[cfg(feature = "sprache")]
        let _rx = {
            let (tx, rx) = tokio::sync::mpsc::channel(1);
            *sperre(&state.live_bild) = Some(tx);
            rx
        };

        state.zuruecksetzen();
        assert!(!state.freigabe.load(Ordering::SeqCst));
        assert!(sperre(&state.sitzung).letztes_png.is_none());
        #[cfg(feature = "sprache")]
        assert!(sperre(&state.live_bild).is_none());
    }
}
