//! Boards (B3) as Tauri commands, plus the watch of the open board. What a board is, how its
//! state is computed and which events are refused decides `lern_core::bretter`.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use lern_core::bretter::whiteboards::{self, Whiteboard};
use lern_core::bretter::{self, BrettKopf, BrettStand, Wache, Wer};
use lern_core::log::Event;
use lern_core::sync::AenderungsWache;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{aktueller_vault, AppState};

/// Event with the new state of the watched board, see `BRETT_EREIGNIS` in `app/src/brett/api.ts`.
pub const EREIGNIS: &str = "brett";

/// Event without a payload: a line was appended in `sitzungen/`, where the blocks of a whiteboard
/// land (`wb_block`); see `VERLAUF_EREIGNIS` in `app/src/brett/api.ts`.
pub const VERLAUF_EREIGNIS: &str = "wb";

type BrettWacheEintrag = (u64, Wache, Option<AenderungsWache>);

/// The watch of the board that is open, with the one of its `wb_…` events; at most one.
#[derive(Default)]
pub struct BrettState {
    wache: Arc<tokio::sync::Mutex<Option<BrettWacheEintrag>>>,
    /// Bumped by [`wache_beenden`] so an in-flight [`brett_wache`] for the previous vault
    /// discards its watcher instead of installing it after a vault switch.
    stand: Arc<AtomicU64>,
}

/// KW14, FX1 B5: how many forgotten topics the core has for tonight (the subject it chooses). The
/// evening button shows only for more than none, and names the number.
#[tauri::command]
pub async fn vergessen_anzahl(state: State<'_, AppState>) -> Result<usize, String> {
    let sprache = crate::aktuelle_sprache(&state);
    let vault = aktueller_vault(&state)?;
    let heute = chrono::Local::now().date_naive();
    bretter::vergessen::fach_waehlen(&vault, heute)
        .map(|w| w.map_or(0, |(_, liste)| liste.len()))
        .map_err(|e| crate::kern_fehler(sprache, e))
}

pub fn liste_von(state: &AppState) -> Result<Vec<BrettKopf>, String> {
    let sprache = crate::aktuelle_sprache(state);
    bretter::liste(&aktueller_vault(state)?).map_err(|e| crate::kern_fehler(sprache, e))
}

pub fn lesen_von(state: &AppState, id: &str) -> Result<BrettStand, String> {
    let sprache = crate::aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    lern_core::absturz::setze_breadcrumb(&vault, "whiteboard");
    bretter::lesen(&vault, id).map_err(|e| crate::kern_fehler(sprache, e))
}

/// `fach`, `thema` and `lektion` are IDs; without all three it is a free board.
pub fn anlegen_von(
    state: &AppState,
    titel: &str,
    fach: Option<&str>,
    thema: Option<&str>,
    lektion: Option<&str>,
) -> Result<BrettKopf, String> {
    let sprache = crate::aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    lern_core::absturz::setze_breadcrumb(&vault, "whiteboard");
    bretter::anlegen(&vault, titel, fach, thema, lektion)
        .map_err(|e| crate::kern_fehler(sprache, e))
}

/// Appends one event and gives the state after it, so the app needs not wait for the watch.
pub fn anhaengen_von(state: &AppState, id: &str, ereignis: Event) -> Result<BrettStand, String> {
    let sprache = crate::aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    bretter::anhaengen_und_lesen(&vault, id, ereignis, chrono::Local::now().fixed_offset())
        .map_err(|e| crate::kern_fehler(sprache, e))
}

#[tauri::command]
pub async fn bretter_liste(state: State<'_, AppState>) -> Result<Vec<BrettKopf>, String> {
    liste_von(&state)
}

#[tauri::command]
pub async fn brett_lesen(state: State<'_, AppState>, id: String) -> Result<BrettStand, String> {
    lesen_von(&state, &id)
}

#[tauri::command]
pub async fn brett_anlegen(
    state: State<'_, AppState>,
    titel: String,
    fach: Option<String>,
    thema: Option<String>,
    lektion: Option<String>,
) -> Result<BrettKopf, String> {
    anlegen_von(
        &state,
        &titel,
        fach.as_deref(),
        thema.as_deref(),
        lektion.as_deref(),
    )
}

/// The companion board of a PDF or note (0.9, WBB3): the one that is there, or a new one.
#[tauri::command]
pub async fn begleit_brett(state: State<'_, AppState>, datei: String) -> Result<BrettKopf, String> {
    let vault = aktueller_vault(&state)?;
    bretter::begleit::begleit_brett_fuer_datei(&vault, &datei, chrono::Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// Where the source of a formula lies today (WBB3).
#[tauri::command]
pub async fn quelle_ort(
    state: State<'_, AppState>,
    datei: String,
) -> Result<bretter::begleit::QuelleOrt, String> {
    let vault = aktueller_vault(&state)?;
    bretter::begleit::quelle_ort(&vault, &datei).map_err(|e| e.to_string())
}

/// „Datei neu zuordnen“ (WBB3): what named the lost file `von` means `datei` from now on.
#[tauri::command]
pub async fn datei_neu_zuordnen(
    state: State<'_, AppState>,
    von: String,
    datei: String,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        let id = datei
            .parse()
            .map_err(|_| "Diese Datei gibt es nicht.".to_string())?;
        lern_core::dateien::neu_zuordnen(&vault, &von, id).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn brett_anhaengen(
    state: State<'_, AppState>,
    id: String,
    ereignis: Event,
) -> Result<BrettStand, String> {
    anhaengen_von(&state, &id, ereignis)
}

#[tauri::command]
pub async fn brett_karte_anlegen(
    state: State<'_, AppState>,
    id: String,
    x: f64,
    y: f64,
    kachel: Option<String>,
    von: Option<String>,
) -> Result<bretter::kacheln::NeueKarte, String> {
    let vault = aktueller_vault(&state)?;
    bretter::kacheln::karte_anlegen_mit_id(
        &vault,
        &id,
        x,
        y,
        kachel.as_deref(),
        von.as_deref(),
        chrono::Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// The learner changes the mark of a formula (0.8, K3): `zeile` is the line of a `rechnung`, none
/// for a `formel` or `zeile`. Gives the state after it, like [`brett_anhaengen`].
#[tauri::command]
pub async fn brett_marke(
    state: State<'_, AppState>,
    id: String,
    kachel: String,
    zeile: Option<usize>,
    marke: bretter::block::FormelMarke,
) -> Result<BrettStand, String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = chrono::Local::now().fixed_offset();
    bretter::formel::marke_setzen(&vault, &id, &kachel, zeile, marke, jetzt)
        .and_then(|_| bretter::lesen(&vault, &id))
        .map_err(|e| e.to_string())
}

/// FL10K/FL10A: recording place of the nearest time-linked stroke within `radius` board units.
#[tauri::command]
pub async fn brett_tonstelle(
    state: State<'_, AppState>,
    id: String,
    x: f64,
    y: f64,
    radius: f64,
) -> Result<Option<lern_core::handschrift::Tonstelle>, String> {
    bretter::tonstelle_fuer_punkt(&aktueller_vault(&state)?, &id, x, y, radius)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn brett_kachel_datei(
    state: State<'_, AppState>,
    ziel: String,
) -> Result<Option<(lern_core::Id, lern_core::dateien::Datei)>, String> {
    crate::with_vault(&state, |v| {
        lern_core::bretter::kacheln::kachel_datei(v, &ziel)
    })
}

pub fn dateien_von(
    state: &AppState,
    vault: Option<lern_core::Id>,
    cortex: Option<&str>,
    art: Option<&str>,
) -> Result<Vec<(lern_core::Id, lern_core::dateien::Datei)>, String> {
    let endungen: Option<&[&str]> = match art {
        Some("notiz") => Some(&["md"]),
        Some("medien") => Some(&["pdf", "png", "jpg", "jpeg", "webp"]),
        Some("tex") => Some(&["tex"]),
        _ => None,
    };
    crate::with_vault(state, |v| {
        lern_core::dateien::dateien_auf_geraet(v, vault, cortex, endungen)
    })
}

/// Fast file listing for whiteboard search (`flaechen-suche`) and note tiles without walking disk
/// or reading per-folder switches (#2403, #2415).
#[tauri::command]
pub async fn brett_dateien(
    state: State<'_, AppState>,
    vault: Option<lern_core::Id>,
    cortex: Option<String>,
    art: Option<String>,
) -> Result<Vec<(lern_core::Id, lern_core::dateien::Datei)>, String> {
    dateien_von(&state, vault, cortex.as_deref(), art.as_deref())
}

#[tauri::command]
pub async fn brett_notiz_schreiben(
    state: State<'_, AppState>,
    brett: String,
    kachel: String,
    vorher: String,
    text: String,
) -> Result<(), String> {
    crate::schutz::pruefe_text(&text)?;
    crate::with_vault(&state, |v| {
        lern_core::bretter::kacheln::notiz_schreiben(
            v,
            &brett,
            &kachel,
            &vorher,
            &text,
            chrono::Local::now().fixed_offset(),
        )
    })
}

const WEB_VERBINDEN: std::time::Duration = std::time::Duration::from_secs(5);
const WEB_GESAMT: std::time::Duration = std::time::Duration::from_secs(15);
const MAX_WEB_WEITERLEITUNGEN: usize = 5;

/// Raw HTTP response for a whiteboard `web` tile (final validated URL, optional Content-Type, bytes).
pub struct WebAbruf {
    pub url: String,
    pub content_type: Option<String>,
    pub bytes: Vec<u8>,
}

/// Fetches a web page with SSRF DNS-pinning on the initial URL and every redirect hop:
/// resolves and validates each hop via `aufloesen`, pins `reqwest` with `resolve_to_addrs` and
/// `Policy::none()`, and follows at most `MAX_WEB_WEITERLEITUNGEN` redirects.
async fn web_kachel_abrufen_mit<F>(
    url: &str,
    max_bytes: usize,
    no_proxy: bool,
    aufloesen: F,
) -> Result<WebAbruf, String>
where
    F: Fn(
            String,
        )
            -> Result<lern_core::web_kachel::AufgeloesteUrl, lern_core::web_kachel::WebKachelFehler>
        + Send
        + Sync
        + Clone
        + 'static,
{
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut aktuell = url.to_string();

    for hop in 0..=MAX_WEB_WEITERLEITUNGEN {
        let resolver = aufloesen.clone();
        let ziel = aktuell.clone();
        let aufgeloest = tokio::task::spawn_blocking(move || resolver(ziel))
            .await
            .map_err(|_| "Keine Antwort.".to_string())?
            .map_err(|e| {
                if hop > 0 {
                    "Weiterleitung auf eine ungültige oder private Adresse wurde blockiert."
                        .to_string()
                } else {
                    e.to_string()
                }
            })?;

        let parsed_url = reqwest::Url::parse(&aufgeloest.url).map_err(|_| {
            if hop > 0 {
                "Weiterleitung auf eine ungültige oder private Adresse wurde blockiert.".to_string()
            } else {
                lern_core::web_kachel::WebKachelFehler::UngueltigeUrl.to_string()
            }
        })?;
        // Guard against any host/port parser differential between core validation and reqwest::Url.
        let parsed_host = parsed_url
            .host_str()
            .map(|h| h.trim_start_matches('[').trim_end_matches(']'));
        if !parsed_host.is_some_and(|h| h.eq_ignore_ascii_case(&aufgeloest.host))
            || parsed_url.port_or_known_default() != Some(aufgeloest.port)
        {
            return Err(if hop > 0 {
                "Weiterleitung auf eine ungültige oder private Adresse wurde blockiert.".to_string()
            } else {
                lern_core::web_kachel::WebKachelFehler::Blockiert.to_string()
            });
        }

        let mut builder = reqwest::Client::builder()
            .connect_timeout(WEB_VERBINDEN)
            .timeout(WEB_GESAMT)
            .referer(false)
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(&aufgeloest.host, &aufgeloest.adressen)
            .user_agent("lernplattform");
        if no_proxy {
            builder = builder.no_proxy();
        }
        let http = builder.build().map_err(|_| "Keine Antwort.".to_string())?;
        let mut antwort = http
            .get(parsed_url.clone())
            .send()
            .await
            .map_err(|_| "Keine Antwort.".to_string())?;

        if matches!(antwort.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            if hop >= MAX_WEB_WEITERLEITUNGEN {
                return Err("Zu viele Weiterleitungen.".to_string());
            }
            let Some(loc) = antwort
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
            else {
                return Err(format!(
                    "Der Dienst antwortet mit Status {}.",
                    antwort.status().as_u16()
                ));
            };
            let naechste = parsed_url.join(loc).map_err(|_| {
                "Weiterleitung auf eine ungültige oder private Adresse wurde blockiert.".to_string()
            })?;
            aktuell = naechste.to_string();
            continue;
        }

        if !antwort.status().is_success() {
            return Err(format!(
                "Der Dienst antwortet mit Status {}.",
                antwort.status().as_u16()
            ));
        }
        if antwort
            .content_length()
            .is_some_and(|n| n > max_bytes as u64)
        {
            return Err("Die Antwort ist zu groß.".to_string());
        }
        let end_url = antwort.url().as_str().to_string();
        let content_type = antwort
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let mut bytes = Vec::new();
        while let Some(stueck) = antwort
            .chunk()
            .await
            .map_err(|_| "Keine Antwort.".to_string())?
        {
            if bytes.len().saturating_add(stueck.len()) > max_bytes {
                return Err("Die Antwort ist zu groß.".to_string());
            }
            bytes.extend_from_slice(&stueck);
        }
        return Ok(WebAbruf {
            url: end_url,
            content_type,
            bytes,
        });
    }

    Err("Zu viele Weiterleitungen.".to_string())
}

pub(crate) async fn web_kachel_abrufen(
    url: &str,
    max_bytes: usize,
    no_proxy: bool,
) -> Result<WebAbruf, String> {
    web_kachel_abrufen_mit(url, max_bytes, no_proxy, |u| {
        lern_core::web_kachel::pruefe_und_loese_url(&u)
    })
    .await
}

/// Loads a web page for a whiteboard `web` tile (0.9, RW1): validates the URL and every redirect
/// hop against SSRF in `lern_core::web_kachel`, fetches bytes (unless it is already a direct PDF
/// link), and extracts reader text, metadata, and PDF/arXiv hints.
pub async fn web_kachel_laden_mit<F, Fut>(
    url: &str,
    holen: F,
) -> Result<lern_core::web_kachel::WebInhalt, String>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Result<WebAbruf, String>>,
{
    let sauber = lern_core::web_kachel::pruefe_url(url).map_err(|e| e.to_string())?;
    if lern_core::web_kachel::ist_direktes_pdf(&sauber, None, &[]) {
        return lern_core::web_kachel::extrahiere_webseite(&sauber, Some("application/pdf"), &[])
            .map_err(|e| e.to_string());
    }
    let abruf = holen(sauber.clone()).await?;
    let ziel_url = lern_core::web_kachel::pruefe_url(&abruf.url).unwrap_or(sauber);
    lern_core::web_kachel::extrahiere_webseite(
        &ziel_url,
        abruf.content_type.as_deref(),
        &abruf.bytes,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn web_kachel_laden(
    state: tauri::State<'_, crate::AppState>,
    url: String,
) -> Result<lern_core::web_kachel::WebInhalt, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(
        sprache,
        web_kachel_laden_mit(&url, |u| async move {
            web_kachel_abrufen(&u, lern_core::web_kachel::MAX_WEB_BYTES, false).await
        })
        .await,
    )
}

/// A picture of a web tile pulled onto the board (0.9, RW2): fetched SSRF-checked like the page,
/// stored like a pasted picture (`bretter::bild_ablegen`: PNG, JPG or WebP, 2 MB); returns its path.
#[tauri::command]
pub async fn web_bild_ablegen(state: State<'_, AppState>, url: String) -> Result<String, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let sauber = lern_core::web_kachel::pruefe_url(&url).map_err(|e| e.to_string())?;
        let abruf = web_kachel_abrufen(&sauber, 2 * 1024 * 1024, false).await?;
        bretter::bild_ablegen(&aktueller_vault(&state)?, &abruf.bytes).map_err(|e| e.to_string())
    })
    .await
}

/// The PDF of an `ausschnitt` card (BRETT-K2); its bytes come through `pdf_lesen` like every PDF.
#[tauri::command]
pub async fn brett_ausschnitt_pdf(
    state: State<'_, AppState>,
    quelle: String,
) -> Result<String, String> {
    bretter::ausschnitt_pdf(&aktueller_vault(&state)?, &quelle).map_err(|e| e.to_string())
}

/// A picture pasted with Strg+V (0.7, I4), as base64 without the `data:` prefix: stored under
/// `anhang/wb/`, the path comes back for the `bild` element.
#[tauri::command]
pub async fn brett_bild_ablegen(
    state: State<'_, AppState>,
    bild: String,
) -> Result<String, String> {
    let bytes = crate::schutz::base64_begrenzt(&bild, lern_core::bruecke::MAX_BILD)?;
    bretter::bild_ablegen(&aktueller_vault(&state)?, &bytes).map_err(|e| e.to_string())
}

/// Title and Markdown text of a `lektion` tile (0.6, I3); refused when kept back for an exam.
#[tauri::command]
pub async fn brett_lektion(
    state: State<'_, AppState>,
    id: String,
) -> Result<lern_core::lektion::LektionInhalt, String> {
    lern_core::lektion::lesen(&aktueller_vault(&state)?, &id).map_err(|e| e.to_string())
}

/// The solution sheet of a tile `loesungsblatt` as it stands (0.8.21, A1), with what only the
/// log still has; the core refuses a sheet that is not there.
#[tauri::command]
pub async fn loesungsblatt_lesen(
    state: State<'_, AppState>,
    id: String,
) -> Result<lern_core::loesungsblatt::Loesungsblatt, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        let id = id.parse().map_err(|_| format!("„{id}“ ist keine ID."))?;
        lern_core::loesungsblatt::kern::stand(&vault, id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Dieses Lösungsblatt gibt es auf diesem Gerät nicht.".to_string())
    })
    .await
}

/// „Als PDF speichern“ at a solution sheet (0.8.21, A1b): `seiten` are its A4 pages as JPEG in
/// base64, laid out by the app; `blatt` the fixed ID of the sheet beside the board, if any. Gives
/// the new file's path in its Datei-Vault.
#[tauri::command]
pub async fn loesungsblatt_pdf_speichern(
    state: State<'_, AppState>,
    id: String,
    seiten: Vec<String>,
    blatt: Option<String>,
) -> Result<String, String> {
    crate::with_vault_blocking(&state, move |vault| {
        use base64::Engine;
        let id = id.parse().map_err(|_| format!("„{id}“ ist keine ID."))?;
        let blatt = blatt
            .map(|b| b.parse().map_err(|_| format!("{b} ist keine Kennung")))
            .transpose()?;
        let laenge = seiten.iter().map(String::len).sum();
        if crate::schutz::base64_zu_gross(laenge, lern_core::pdf::MAX_BYTES as usize) {
            return Err("Das Lösungsblatt ist zu groß, um es als PDF zu speichern.".into());
        }
        let seiten = seiten
            .iter()
            .map(|s| base64::engine::general_purpose::STANDARD.decode(s))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Eine Seite ist kein Base64: {e}"))?;
        lern_core::loesungsblatt::als_pdf_speichern(vault, id, &seiten, blatt)
            .map_err(|e| e.to_string())
    })
    .await
}

/// „Nächste Stufe aufdecken“ on a prepared sheet (LZ1, NO9c): the core uncovers the next stage of
/// the task's tile (or the running part) and counts it as help; gives the sheet as written.
#[tauri::command]
pub async fn loesungsblatt_aufdecken(
    state: State<'_, AppState>,
    id: String,
    aufgabe: Option<String>,
) -> Result<lern_core::loesungsblatt::Loesungsblatt, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        lern_core::bretter::uebung::aufdecken_aufgabe(
            &vault,
            id_von(&id)?,
            aufgabe.as_deref(),
            chrono::Local::now().fixed_offset(),
        )
        .map_err(|e| e.to_string())
    })
    .await
}

/// The lines the next click on „Nächste Stufe aufdecken“ would uncover (LZ1, NO9c): of the task's
/// tile (or the running part), for the button's label. Writes nothing.
#[tauri::command]
pub async fn loesungsblatt_naechste_stufe(
    state: State<'_, AppState>,
    id: String,
    aufgabe: Option<String>,
) -> Result<Vec<String>, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        lern_core::bretter::uebung::aufdecken_vorschau_aufgabe(
            &vault,
            id_von(&id)?,
            aufgabe.as_deref(),
        )
        .map(|ids| ids.iter().map(ToString::to_string).collect())
        .map_err(|e| e.to_string())
    })
    .await
}

/// NO9c: lays (or turns) a script PDF as its own column tile on the exercise whiteboard instead of
/// opening the right sidebar. Returns `true` if a PDF tile was laid or updated.
#[tauri::command]
pub async fn uebung_skriptum_spalte(
    state: State<'_, AppState>,
    brett: String,
    quelle: String,
    seite: u32,
    markiere: Option<String>,
) -> Result<bool, String> {
    let vault = aktueller_vault(&state)?;
    lern_core::bretter::uebung::skriptum_spalte(
        &vault,
        &brett,
        &quelle,
        seite,
        markiere.as_deref(),
        chrono::Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// His note at a line of the sheet (0.8.21, A2b, test point 10): text with LaTeX in `$…$`. The
/// core keeps notes his and hints the tutor's; it checks the line is on the sheet.
#[tauri::command]
pub async fn loesungsblatt_notiz(
    state: State<'_, AppState>,
    id: String,
    zeile: String,
    text: String,
) -> Result<lern_core::loesungsblatt::Loesungsblatt, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        use lern_core::loesungsblatt::{kern, Anker};
        let vault = aktueller_vault(&state)?;
        let anker = Anker {
            zeile: id_von(&zeile)?,
            ausschnitt: None,
        };
        kern::notiz(&vault, id_von(&id)?, kern::Wer::Nutzer, anker, &text)
            .map(|(b, _)| b)
            .map_err(|e| e.to_string())
    })
    .await
}

/// Changes his own note, `None` takes it away (0.8.21, A2b); a hint of the tutor's the core refuses.
#[tauri::command]
pub async fn loesungsblatt_notiz_aendern(
    state: State<'_, AppState>,
    id: String,
    notiz: String,
    text: Option<String>,
) -> Result<lern_core::loesungsblatt::Loesungsblatt, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        use lern_core::loesungsblatt::kern;
        let vault = aktueller_vault(&state)?;
        kern::notiz_aendern(
            &vault,
            id_von(&id)?,
            kern::Wer::Nutzer,
            id_von(&notiz)?,
            text.as_deref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
}

fn id_von(id: &str) -> Result<lern_core::Id, String> {
    id.parse().map_err(|_| format!("„{id}“ ist keine ID."))
}

/// The whiteboards of every Cortex, the last used first (0.6, K1).
#[tauri::command]
pub async fn whiteboards_liste(state: State<'_, AppState>) -> Result<Vec<Whiteboard>, String> {
    whiteboards::liste(&aktueller_vault(&state)?).map_err(|e| e.to_string())
}

/// A click on the name (0.6, K1): the title and the file under `Whiteboards/`.
#[tauri::command]
pub async fn whiteboard_umbenennen(
    state: State<'_, AppState>,
    id: String,
    titel: String,
) -> Result<BrettKopf, String> {
    whiteboards::umbenennen(
        &aktueller_vault(&state)?,
        &id,
        &titel,
        Wer::Ich,
        chrono::Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// What happened at a whiteboard (0.6, F1): one `wb_…` event into `sitzungen/`. The core checks
/// it and sets `t` and `geraet`; a refused one rejects with the core's message.
#[tauri::command]
pub async fn wb_protokoll(state: State<'_, AppState>, ereignis: Event) -> Result<(), String> {
    bretter::protokoll::schreibe(
        &aktueller_vault(&state)?,
        ereignis,
        chrono::Local::now().fixed_offset(),
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// The feedback button at a tile, or in the tutor window without `kachel` (0.7, I1): the
/// judgement goes into the history, the rule to the kind of the block. Gives the rule, none
/// after „gut“ without a sentence.
#[tauri::command]
pub async fn wb_feedback_knopf(
    state: State<'_, AppState>,
    brett: String,
    kachel: Option<String>,
    gut: bool,
    betrifft: String,
    text: String,
) -> Result<Option<lern_core::gefuehrt::erfahrungen::Erfahrung>, String> {
    lern_core::gefuehrt::erfahrungen::von_knopf(
        &aktueller_vault(&state)?,
        &brett,
        kachel.as_deref(),
        gut,
        &betrifft,
        &text,
        chrono::Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

pub fn ueberarbeitung_von(
    state: &AppState,
    brett: &str,
) -> Result<bretter::ueberarbeiten::Ueberarbeitung, String> {
    if brett.trim().is_empty() {
        return Ok(bretter::ueberarbeiten::Ueberarbeitung::default());
    }
    bretter::ueberarbeiten::stand(&aktueller_vault(state)?, brett).map_err(|e| e.to_string())
}

/// Tiles being redrawn and the one just redrawn (KU1); the rule is the core's.
#[tauri::command]
pub async fn wb_ueberarbeitung(
    state: State<'_, AppState>,
    brett: String,
) -> Result<bretter::ueberarbeiten::Ueberarbeitung, String> {
    ueberarbeitung_von(&state, &brett)
}

/// „Von hier weiter“ at a redrawn tile (KU1): the lesson goes back to the dot that showed it.
#[tauri::command]
pub async fn wb_ab_kachel(
    state: State<'_, AppState>,
    brett: String,
    kachel: String,
) -> Result<(), String> {
    bretter::ueberarbeiten::ab_kachel(
        &aktueller_vault(&state)?,
        &brett,
        &kachel,
        chrono::Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// KW3: „Von hier weiter“ or „nochmal“ from the menu of big tile `nummer` (from 1), also in a
/// lesson that ended.
#[tauri::command]
pub async fn wb_ab_punkt(
    state: State<'_, AppState>,
    brett: String,
    nummer: usize,
    nochmal: bool,
    abschnitt: Option<usize>,
) -> Result<(), String> {
    bretter::plan::ab::ab_punkt(
        &aktueller_vault(&state)?,
        &brett,
        bretter::plan::ab::WegBefehl {
            nummer,
            nochmal,
            abschnitt,
        },
        chrono::Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// KW12: what was on in today's lecture, ordered by the core (his answer, if he gave one).
#[tauri::command]
pub async fn vorlesung_heute(
    state: State<'_, AppState>,
) -> Result<bretter::vorlesung::VorlesungHeute, String> {
    bretter::vorlesung::heute(&aktueller_vault(&state)?, chrono::Local::now().date_naive())
        .map_err(|e| e.to_string())
}

/// KW3: his words on a board with a lesson. A command on the way („von der Zwei weiter“) moves the
/// lesson and comes back; anything else is `None` and goes to the tutor.
#[tauri::command]
pub async fn wb_weg_befehl(
    state: State<'_, AppState>,
    brett: String,
    text: String,
) -> Result<Option<bretter::plan::ab::WegBefehl>, String> {
    bretter::plan::ab::befehl(
        &aktueller_vault(&state)?,
        &brett,
        &text,
        chrono::Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// The `wb_…` events of one whiteboard in log order (0.6, A2): the app plays the block shown last.
#[tauri::command]
pub async fn wb_verlauf(state: State<'_, AppState>, id: String) -> Result<Vec<Event>, String> {
    verlauf_von(&state, &id)
}

pub fn verlauf_von(state: &AppState, id: &str) -> Result<Vec<Event>, String> {
    bretter::protokoll::lesen(&aktueller_vault(state)?, Some(id)).map_err(|e| e.to_string())
}

/// The moves of a board that "Rückgängig" can still take back, read from its history (WB1b).
#[tauri::command]
pub async fn wb_zuege(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<bretter::zuege::Zug>, String> {
    bretter::zuege::offene(&aktueller_vault(&state)?, &id).map_err(|e| e.to_string())
}

fn drop_wache(alt: BrettWacheEintrag) {
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn_blocking(move || drop(alt));
    } else {
        drop(alt);
    }
}

fn wache_beenden_in(brett: &BrettState) {
    let neu = brett.stand.fetch_add(1, Ordering::SeqCst) + 1;
    if let Ok(mut wache) = brett.wache.try_lock() {
        if let Some(alt) = wache.take() {
            drop_wache(alt);
        }
    } else if let Ok(handle) = tokio::runtime::Handle::try_current() {
        let wache = Arc::clone(&brett.wache);
        handle.spawn(async move {
            let alt = {
                let mut guard = wache.lock().await;
                if guard.as_ref().is_some_and(|(g, _, _)| *g < neu) {
                    guard.take()
                } else {
                    None
                }
            };
            if let Some(alt) = alt {
                let _ = tokio::task::spawn_blocking(move || drop(alt)).await;
            }
        });
    }
}

/// Ends the watch of the open board; the vault changes, its boards are not the new vault's.
pub fn wache_beenden<R: tauri::Runtime>(app: &AppHandle<R>) {
    wache_beenden_in(&app.state::<BrettState>());
}

/// Watches the board `id` instead of the one before; `None` ends the watch (board closed).
// Serialized via `tokio::sync::Mutex` so closing one board and opening the next cannot swap,
// while watcher start/stop runs off the UI and Tokio worker threads via `spawn_blocking`.
#[tauri::command]
pub async fn brett_wache(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<(), String> {
    let brett = app.state::<BrettState>();
    let gen = brett.stand.load(Ordering::SeqCst);
    let mut wache = brett.wache.lock().await;
    let alt = wache.take();
    let vault = id.as_ref().map(|_| aktueller_vault(&state)).transpose();
    let stand = Arc::clone(&brett.stand);
    let app_klon = app.clone();
    let neu = tauri::async_runtime::spawn_blocking(
        move || -> Result<Option<(Wache, Option<AenderungsWache>)>, String> {
            // The old watch ends first, so it cannot send a state of the board before.
            drop(alt);
            let vault = vault?;
            let (Some(id), Some(vault)) = (id, vault) else {
                return Ok(None);
            };
            if stand.load(Ordering::SeqCst) != gen {
                return Ok(None);
            }
            let handle = app_klon.clone();
            let w = Wache::start(&vault, &id, move |stand| {
                if let Ok(stand) = stand {
                    let _ = handle.emit(EREIGNIS, stand);
                }
            })
            .map_err(|e| e.to_string())?;
            // A block changes nothing in the board's log when it only points at tiles that lie
            // (A2), so the app is also told when `sitzungen/` changes. Without this watch the
            // board still works.
            let ordner = vault.path(bretter::protokoll::ORDNER);
            let handle = app_klon;
            let verlauf = std::fs::create_dir_all(&ordner)
                .map_err(|e| e.to_string())
                .and_then(|()| {
                    AenderungsWache::start(&ordner, move || {
                        let _ = handle.emit(VERLAUF_EREIGNIS, ());
                    })
                    .map_err(|e| e.to_string())
                })
                .inspect_err(|e| eprintln!("Whiteboard ohne Wache des Verlaufs: {e}"))
                .ok();
            if stand.load(Ordering::SeqCst) != gen {
                drop((w, verlauf));
                return Ok(None);
            }
            Ok(Some((w, verlauf)))
        },
    )
    .await
    .map_err(|e| e.to_string())??;
    if let Some((w, verlauf)) = neu {
        *wache = Some((gen, w, verlauf));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;
    use serde_json::json;

    fn ev(v: serde_json::Value) -> Event {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn a_board_is_created_written_and_read_through_the_commands() {
        let state = AppState::default();
        assert_eq!(liste_von(&state).unwrap_err(), crate::NO_VAULT);
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        let kopf = anlegen_von(&state, "Probe", None, None, None).unwrap();
        assert_eq!(liste_von(&state).unwrap(), std::slice::from_ref(&kopf));
        let lege = json!({"art": "brett_lege", "wer": "ich", "element":
            {"art": "text", "id": "01M75B3838V37E3S3E28JT97KB", "text": "Hallo", "x": 1, "y": 2}});
        let st = anhaengen_von(&state, &kopf.id, ev(lege.clone())).unwrap();
        assert_eq!(st.elemente.len(), 1);
        assert_eq!(lesen_von(&state, &kopf.id).unwrap(), st);

        // Refused by the core: its message comes through, nothing is appended.
        let fehler = anhaengen_von(&state, &kopf.id, ev(lege)).unwrap_err();
        let kern = bretter::anhaengen(
            &Vault::open(dir.path()).unwrap(),
            &kopf.id,
            ev(json!({"art": "brett_lege", "wer": "ich", "element":
                {"art": "text", "id": "01M75B3838V37E3S3E28JT97KB", "text": "Hallo", "x": 1, "y": 2}})),
            chrono::Local::now().fixed_offset(),
        )
        .unwrap_err()
        .to_string();
        assert_eq!(fehler, kern);
        assert!(fehler.starts_with("`brett_lege` abgelehnt"), "{fehler}");
        assert_eq!(lesen_von(&state, &kopf.id).unwrap(), st);
        // What happened at the whiteboard comes back in log order, only its own.
        assert!(verlauf_von(&state, &kopf.id).unwrap().is_empty());
        let vault = Vault::open(dir.path()).unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let anderes = anlegen_von(&state, "Anderes", None, None, None).unwrap();
        for brett in [&kopf.id, &anderes.id] {
            let e = ev(json!({"art": "wb_geoeffnet", "brett": brett}));
            bretter::protokoll::schreibe(&vault, e, jetzt).unwrap();
        }
        let verlauf = verlauf_von(&state, &kopf.id).unwrap();
        assert_eq!(verlauf.len(), 1);
        assert_eq!(verlauf[0]["brett"], json!(kopf.id));

        assert!(anlegen_von(&state, " ", None, None, None).is_err());
        let fehlt = anlegen_von(&state, "B", Some(&kopf.id), None, None).unwrap_err();
        assert!(fehlt.contains("gibt es im Vault nicht"), "{fehlt}");
    }

    #[test]
    fn wb_ueberarbeitung_ignores_empty_board_id() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        assert_eq!(
            ueberarbeitung_von(&state, "").unwrap(),
            bretter::ueberarbeiten::Ueberarbeitung::default()
        );
        assert_eq!(
            ueberarbeitung_von(&state, "   ").unwrap(),
            bretter::ueberarbeiten::Ueberarbeitung::default()
        );
    }

    #[test]
    fn brett_dateien_filters_notes_and_media_without_scanning_disk() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        let drive = tempfile::tempdir().unwrap();
        for rel in [
            "T3/Wellen.md",
            "T3/Optik.md",
            "T3/blatt3.pdf",
            "T3/bild.png",
            "T4/Fremd.md",
        ] {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "x").unwrap();
        }
        let ein = lern_core::dateien::einrichten(&vault, drive.path()).unwrap();
        lern_core::dateien::einlesen(&vault, ein.id).unwrap();
        // Remove one file on disk so `da` becomes false; it must be excluded from filtered searches.
        std::fs::remove_file(drive.path().join("T3/Optik.md")).unwrap();

        let notizen = dateien_von(&state, None, Some("T3"), Some("notiz")).unwrap();
        assert_eq!(
            notizen
                .iter()
                .map(|(v, d)| (*v, d.pfad.as_str()))
                .collect::<Vec<_>>(),
            vec![(ein.id, "T3/Wellen.md")]
        );

        let medien = dateien_von(&state, None, Some("T3"), Some("medien")).unwrap();
        assert_eq!(
            medien
                .iter()
                .map(|(_, d)| d.pfad.as_str())
                .collect::<Vec<_>>(),
            vec!["T3/bild.png", "T3/blatt3.pdf"]
        );

        let alle_vault = dateien_von(&state, Some(ein.id), None, None).unwrap();
        assert_eq!(alle_vault.len(), 5);
    }

    #[test]
    fn brett_dateien_filters_tex_without_scanning_disk() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        let drive = tempfile::tempdir().unwrap();
        for rel in [
            "T3/blatt3.pdf",
            "T3/blatt3.tex",
            "T3/weg.tex",
            "T3/notiz.md",
            "T4/skript.TEX",
        ] {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "x").unwrap();
        }
        let ein = lern_core::dateien::einrichten(&vault, drive.path()).unwrap();
        lern_core::dateien::einlesen(&vault, ein.id).unwrap();
        std::fs::remove_file(drive.path().join("T3/weg.tex")).unwrap();

        let tex = dateien_von(&state, Some(ein.id), None, Some("tex")).unwrap();
        assert_eq!(
            tex.iter()
                .map(|(v, d)| (*v, d.pfad.as_str()))
                .collect::<Vec<_>>(),
            vec![(ein.id, "T3/blatt3.tex"), (ein.id, "T4/skript.TEX")]
        );
    }

    #[tokio::test]
    async fn web_kachel_laden_blocks_ssrf_and_skips_fetch_for_direct_pdf() {
        let mut aufgerufen = false;
        let err = web_kachel_laden_mit("http://127.0.0.1/intern", |_| {
            aufgerufen = true;
            async {
                Ok(WebAbruf {
                    url: String::new(),
                    content_type: None,
                    bytes: Vec::new(),
                })
            }
        })
        .await;
        assert!(err.is_err());
        assert!(!aufgerufen);

        let pdf = web_kachel_laden_mit("https://arxiv.org/pdf/2301.07041.pdf", |_| {
            aufgerufen = true;
            async {
                Ok(WebAbruf {
                    url: String::new(),
                    content_type: None,
                    bytes: Vec::new(),
                })
            }
        })
        .await
        .unwrap();
        assert!(!aufgerufen);
        assert_eq!(
            pdf.pdf_hinweis.as_ref().and_then(|h| h.arxiv_id.as_deref()),
            Some("2301.07041")
        );

        let seite = web_kachel_laden_mit("https://example.org/artikel", |u| async move {
            Ok(WebAbruf {
                url: u,
                content_type: Some("text/html; charset=utf-8".into()),
                bytes: b"<html><head><title>Optik</title></head><body><main><p>Licht bricht sich.</p></main></body></html>".to_vec(),
            })
        })
        .await
        .unwrap();
        assert_eq!(seite.titel, "Optik");
        assert_eq!(seite.lesetext, "Licht bricht sich.");
    }

    #[tokio::test]
    async fn web_kachel_abrufen_blocks_redirect_to_loopback_and_private_ips() {
        use std::io::{Read, Write};
        use std::net::{SocketAddr, TcpListener};

        fn starte_redirect_server(ziel: String) -> (String, SocketAddr) {
            let hoerer = TcpListener::bind("127.0.0.1:0").unwrap();
            let adresse = hoerer.local_addr().unwrap();
            std::thread::spawn(move || {
                if let Ok((mut leitung, _)) = hoerer.accept() {
                    let mut buf = [0u8; 1024];
                    let _ = leitung.read(&mut buf);
                    let antwort = format!(
                        "HTTP/1.1 302 Found\r\nLocation: {ziel}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    );
                    let _ = leitung.write_all(antwort.as_bytes());
                }
            });
            (format!("http://{adresse}/redirect"), adresse)
        }

        fn erlaube_start(
            start_url: String,
            addr: SocketAddr,
        ) -> impl Fn(
            String,
        ) -> Result<
            lern_core::web_kachel::AufgeloesteUrl,
            lern_core::web_kachel::WebKachelFehler,
        > + Send
               + Sync
               + Clone
               + 'static {
            move |u: String| {
                if u == start_url {
                    Ok(lern_core::web_kachel::AufgeloesteUrl {
                        url: u,
                        host: "127.0.0.1".into(),
                        port: addr.port(),
                        adressen: vec![addr],
                    })
                } else {
                    lern_core::web_kachel::pruefe_und_loese_url(&u)
                }
            }
        }

        // Direct loopback target must be blocked before connecting.
        let intern_ziel = TcpListener::bind("127.0.0.1:0").unwrap();
        intern_ziel.set_nonblocking(true).unwrap();
        let intern_addr = intern_ziel.local_addr().unwrap();
        let err = web_kachel_abrufen(
            &format!("http://{intern_addr}/geheim"),
            lern_core::web_kachel::MAX_WEB_BYTES,
            true,
        )
        .await
        .err()
        .expect("direct loopback must be blocked");
        assert!(err.contains("blockiert"), "{err}");
        assert!(
            matches!(intern_ziel.accept(), Err(e) if e.kind() == std::io::ErrorKind::WouldBlock),
            "internal loopback target must not receive any direct request"
        );

        // Loopback target must never be contacted via redirect.
        let (url_loopback, addr_loopback) =
            starte_redirect_server(format!("http://{intern_addr}/geheim"));
        let err = web_kachel_abrufen_mit(
            &url_loopback,
            lern_core::web_kachel::MAX_WEB_BYTES,
            true,
            erlaube_start(url_loopback.clone(), addr_loopback),
        )
        .await
        .err()
        .expect("redirect to loopback must be blocked");
        assert!(err.contains("blockiert"), "{err}");
        assert!(
            matches!(intern_ziel.accept(), Err(e) if e.kind() == std::io::ErrorKind::WouldBlock),
            "internal loopback target must not receive any request"
        );

        // Private RFC1918 HTTPS target must also be blocked on redirect.
        let (url_privat, addr_privat) = starte_redirect_server("https://192.168.1.1/router".into());
        let err = web_kachel_abrufen_mit(
            &url_privat,
            lern_core::web_kachel::MAX_WEB_BYTES,
            true,
            erlaube_start(url_privat.clone(), addr_privat),
        )
        .await
        .err()
        .expect("redirect to private IP must be blocked");
        assert!(err.contains("blockiert"), "{err}");
    }

    #[test]
    fn id_von_and_missing_vault_or_board_paths_are_rejected() {
        let valid = lern_core::Id::new();
        assert_eq!(id_von(&valid.to_string()).unwrap(), valid);
        assert!(id_von("keine-id").unwrap_err().contains("ist keine ID."));
        assert!(id_von("").is_err());

        let state = AppState::default();
        assert_eq!(lesen_von(&state, "x").unwrap_err(), crate::NO_VAULT);
        assert_eq!(
            anlegen_von(&state, "Titel", None, None, None).unwrap_err(),
            crate::NO_VAULT
        );
        assert_eq!(
            dateien_von(&state, None, None, None).unwrap_err(),
            crate::NO_VAULT
        );
        assert_eq!(verlauf_von(&state, "x").unwrap_err(), crate::NO_VAULT);
        assert_eq!(
            ueberarbeitung_von(&state, "nicht-leer").unwrap_err(),
            crate::NO_VAULT
        );

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();
        assert!(lesen_von(&state, "unbekanntes-brett").is_err());
    }

    #[tokio::test]
    async fn web_kachel_laden_rejects_bad_scheme_and_falls_back_on_private_final_url() {
        let mut aufgerufen = false;
        assert!(web_kachel_laden_mit("file:///etc/passwd", |_| {
            aufgerufen = true;
            async { unreachable!() }
        })
        .await
        .is_err());
        assert!(!aufgerufen);

        let err = web_kachel_laden_mit("https://example.org/fehler", |_| async {
            Err("Netzwerkfehler".into())
        })
        .await
        .unwrap_err();
        assert_eq!(err, "Netzwerkfehler");

        // If the fetcher reports an unsafe final URL, the validated original URL is kept.
        let seite = web_kachel_laden_mit("https://example.org/artikel", |_| async {
            Ok(WebAbruf {
                url: "http://127.0.0.1/intern".into(),
                content_type: Some("text/html".into()),
                bytes: b"<html><head><title>Test</title></head><body><p>Hallo</p></body></html>"
                    .to_vec(),
            })
        })
        .await
        .unwrap();
        assert_eq!(seite.url, "https://example.org/artikel");
    }

    #[tokio::test]
    async fn web_kachel_abrufen_enforces_http_status_and_max_bytes() {
        use std::io::{Read, Write};
        use std::net::{SocketAddr, TcpListener};

        fn starte_server(antwort: String) -> (String, SocketAddr) {
            let hoerer = TcpListener::bind("127.0.0.1:0").unwrap();
            let adresse = hoerer.local_addr().unwrap();
            std::thread::spawn(move || {
                if let Ok((mut leitung, _)) = hoerer.accept() {
                    let mut buf = [0u8; 1024];
                    let _ = leitung.read(&mut buf);
                    let _ = leitung.write_all(antwort.as_bytes());
                }
            });
            (format!("http://{adresse}/"), adresse)
        }

        fn lokal(
            addr: SocketAddr,
        ) -> impl Fn(
            String,
        ) -> Result<
            lern_core::web_kachel::AufgeloesteUrl,
            lern_core::web_kachel::WebKachelFehler,
        > + Send
               + Sync
               + Clone
               + 'static {
            move |u: String| {
                Ok(lern_core::web_kachel::AufgeloesteUrl {
                    url: u,
                    host: "127.0.0.1".into(),
                    port: addr.port(),
                    adressen: vec![addr],
                })
            }
        }

        // Non-2xx status code fails with status number.
        let (url_404, addr_404) = starte_server(
            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
        );
        let err = web_kachel_abrufen_mit(&url_404, 1024, true, lokal(addr_404))
            .await
            .err()
            .unwrap();
        assert!(err.contains("Status 404"), "{err}");

        // Declared Content-Length above max_bytes is rejected immediately.
        let (url_cl, addr_cl) = starte_server(
            "HTTP/1.1 200 OK\r\nContent-Length: 5000\r\nConnection: close\r\n\r\n".into(),
        );
        let err = web_kachel_abrufen_mit(&url_cl, 100, true, lokal(addr_cl))
            .await
            .err()
            .unwrap();
        assert!(err.contains("zu groß"), "{err}");

        // Streamed body without Content-Length above max_bytes is also rejected.
        let body = "x".repeat(200);
        let (url_stream, addr_stream) = starte_server(format!(
            "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{body}"
        ));
        let err = web_kachel_abrufen_mit(&url_stream, 100, true, lokal(addr_stream))
            .await
            .err()
            .unwrap();
        assert!(err.contains("zu groß"), "{err}");
    }

    #[tokio::test]
    async fn wache_beenden_does_not_deadlock_inside_async_runtime_and_clears_stale_entry() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let kopf = bretter::anlegen(&vault, "Wache-Test", None, None, None).unwrap();

        let brett = BrettState::default();
        let gen0 = brett.stand.load(Ordering::SeqCst);
        let w = Wache::start(&vault, &kopf.id, |_| {}).unwrap();

        // Hold the async mutex as an in-flight `brett_wache` does, then call sync `wache_beenden_in`.
        let mut guard = brett.wache.lock().await;
        wache_beenden_in(&brett);
        assert_eq!(brett.stand.load(Ordering::SeqCst), gen0 + 1);
        // Even if the in-flight transition stored its stale generation before releasing the lock,
        // the cleanup task spawned by `wache_beenden_in` must clear it once the lock is dropped.
        *guard = Some((gen0, w, None));
        drop(guard);

        tokio::task::yield_now().await;
        let guard = brett.wache.lock().await;
        assert!(guard.is_none());
    }
}
