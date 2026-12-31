//! Tauri commands for the Datei-Vaults (`docs/format/dateien.md`): what the first start needs.
//! Rules live in `lern_core::dateien`.

use std::path::Path;

use lern_core::dateien::{
    self, Abgleich, AbgleichFehler, Datei, DateiVault, Eingerichtet, Einlesen, OrdnerSchalter,
    Schalter, Vorschlag,
};
use lern_core::einordnen;
use lern_core::{Id, Vault};
use lern_ki_http::{einordnen_vorschlagen, Eingeordnet, EINORDNEN_MAX_TOKENS};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::sicherung::{AutoSync, Botschaft};
use crate::tutor::TutorState;
use crate::verbindungen;
use crate::{
    aktueller_vault, core_err, with_vault, with_vault_blocking, with_vault_text, AppState,
};

/// Top-level folders of a Datei-Vault on this device, sorted, for the Cortex page. Hidden names
/// and symlinks are left out, as the scan of `dateien::einlesen` does.
pub fn ordner_von(state: &AppState, vault: Id) -> Result<Vec<String>, String> {
    with_vault_text(state, |v| {
        let pfad = dateien::vaults(v)
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|d| d.id == vault)
            .and_then(|d| d.pfad)
            .ok_or("Dieser Vault ist auf diesem Gerät nicht eingerichtet.")?;
        let liste = std::fs::read_dir(&pfad).map_err(|e| format!("{pfad}: {e}"))?;
        let mut out: Vec<String> = liste
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| !n.starts_with('.'))
            .collect();
        out.sort();
        Ok(out)
    })
}

// async: all of these read or append the memory's log; einlesen walks the whole folder.
#[tauri::command]
pub async fn dateien_vaults(state: State<'_, AppState>) -> Result<Vec<DateiVault>, String> {
    with_vault(&state, dateien::vaults)
}

/// Active Cortices across all Datei-Vaults on this device, read from the memory log without walking disk (#2382).
pub fn cortexe_auf_geraet(v: &Vault) -> lern_core::Result<Vec<String>> {
    let mut alle = std::collections::BTreeSet::new();
    for d in dateien::vaults(v)? {
        if d.pfad.is_some() {
            alle.extend(dateien::cortexe(v, d.id)?);
        }
    }
    Ok(alle.into_iter().collect())
}

#[tauri::command]
pub async fn dateien_cortexe(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    with_vault(&state, cortexe_auf_geraet)
}

#[tauri::command]
pub async fn dateien_einrichten(
    state: State<'_, AppState>,
    pfad: String,
) -> Result<Eingerichtet, String> {
    with_vault(&state, |v| dateien::einrichten(v, Path::new(&pfad)))
}

#[tauri::command]
pub async fn dateien_entfernen(state: State<'_, AppState>, vault: Id) -> Result<(), String> {
    with_vault(&state, |v| dateien::entfernen(v, vault))
}

#[tauri::command]
pub async fn dateien_ordner(state: State<'_, AppState>, vault: Id) -> Result<Vec<String>, String> {
    ordner_von(&state, vault)
}

#[tauri::command]
pub async fn dateien_schalter_setzen(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
    schalter: Schalter,
    an: bool,
) -> Result<(), String> {
    with_vault(&state, |v| {
        dateien::schalter_setzen(v, vault, &ordner, schalter, an)
    })
}

/// The command that syncs Google Drive on this device; empty: no Drive step.
#[tauri::command]
pub async fn dateien_drive_befehl(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    with_vault(&state, |v| Ok(dateien::drive_befehl(v)))
}

/// Returns true for Windows drive-letter paths like `C:`, `C:\Uni`, or `C:/Uni`.
fn ist_windows_laufwerk(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 2
        && b[0].is_ascii_alphabetic()
        && b[1] == b':'
        && (b.len() == 2 || matches!(b[2], b'\\' | b'/'))
}

/// Strict allowlist for rclone remote prefixes (`^[A-Za-z0-9_-]+:`): rejects connection-string
/// remotes like `:sftp,host=...:` or `gdrive,option=...:`.
fn ist_gueltiger_rclone_remote(s: &str) -> bool {
    if ist_windows_laufwerk(s) {
        return false;
    }
    let Some((name, _)) = s.split_once(':') else {
        return false;
    };
    !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn ist_lokaler_drive_pfad(s: &str) -> bool {
    if s.starts_with('-') {
        return false;
    }
    if ist_windows_laufwerk(s) {
        return !s[2..].contains(':');
    }
    !s.contains(':')
}

/// Allows only empty (disable), `systemctl --user start <unit>.service`, or safe `rclone`
/// sync subcommands with exactly one named remote and one local path (no options) from the
/// webview IPC so XSS cannot register arbitrary commands (RCE).
fn pruefe_drive_befehl(befehl: &[String]) -> Result<(), String> {
    if befehl.is_empty() {
        return Ok(());
    }
    if befehl
        .iter()
        .any(|a| a.is_empty() || a.contains(['\0', '\n', '\r']))
    {
        return Err("Ungültige Zeichen im Drive-Befehl.".into());
    }
    let prog = befehl[0].as_str();
    if prog == "systemctl" {
        let ok = befehl.len() == 4
            && befehl[1] == "--user"
            && befehl[2] == "start"
            && befehl[3].ends_with(".service")
            && !befehl[3].starts_with('-')
            && befehl[3]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '@'));
        return if ok {
            Ok(())
        } else {
            Err("Mit systemctl ist über die App nur `systemctl --user start <dienst>.service` erlaubt.".into())
        };
    }
    if matches!(prog, "rclone" | "rclone.exe") {
        let sub = befehl.get(1).map(String::as_str).unwrap_or_default();
        if !matches!(sub, "bisync" | "sync" | "copy") {
            return Err(
                "Mit rclone sind über die App nur die Unterbefehle `bisync`, `sync` und `copy` erlaubt."
                    .into(),
            );
        }
        if befehl[2..].iter().any(|a| a.starts_with('-')) {
            return Err(
                "Optionen für rclone sind über die App nicht erlaubt; bitte über `lern` oder einen systemd-Dienst setzen."
                    .into(),
            );
        }
        if befehl.len() != 4 {
            return Err(
                "Mit rclone erwartet die App genau Unterbefehl, Quelle und Ziel ohne Optionen; andere Befehle bitte über `lern` setzen."
                    .into(),
            );
        }
        let (a, b) = (befehl[2].as_str(), befehl[3].as_str());
        let ok = (ist_gueltiger_rclone_remote(a) && ist_lokaler_drive_pfad(b))
            || (ist_lokaler_drive_pfad(a) && ist_gueltiger_rclone_remote(b));
        return if ok {
            Ok(())
        } else {
            Err(
                "Mit rclone erwartet die App genau ein Remote (`Name:Pfad` aus Buchstaben, Ziffern, `_`, `-`) und einen lokalen Ordner; andere Befehle bitte über `lern` setzen."
                    .into(),
            )
        };
    }
    Err(
        "Über die App sind nur `rclone` (bisync/sync/copy) oder `systemctl --user start <dienst>.service` erlaubt; andere Befehle bitte über `lern` setzen."
            .into(),
    )
}

#[tauri::command]
pub async fn dateien_drive_befehl_setzen(
    state: State<'_, AppState>,
    befehl: Vec<String>,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        pruefe_drive_befehl(&befehl)?;
        with_vault(&state, |v| dateien::drive_befehl_setzen(v, &befehl))
    })
    .await
}

/// Files read of files on disk, for the band "Dateien werden eingelesen".
#[derive(Clone, Serialize)]
pub struct Einlesestand {
    pub fertig: usize,
    pub gesamt: usize,
}

#[tauri::command]
pub async fn dateien_einlesen(
    state: State<'_, AppState>,
    vault: Id,
    kanal: Channel<Einlesestand>,
) -> Result<Einlesen, String> {
    with_vault_blocking(&state, move |v| {
        dateien::einlesen_mit(v, vault, &mut |fertig, gesamt| {
            // Every 50 files is enough for the band; one message per file of 2274 would flood the page.
            if fertig % 50 == 0 || fertig == gesamt {
                let _ = kanal.send(Einlesestand { fertig, gesamt });
            }
        })
        .map_err(core_err)
    })
    .await
}

/// What the Explorer shows of one Datei-Vault: the files the memory knows, every folder on disk
/// (also empty ones), the top-level folders that are a Cortex and the folders (`""` the root)
/// whose files the tutor may move (the user always may).
#[derive(Debug, Serialize)]
pub struct Baum {
    pub dateien: Vec<Datei>,
    pub ordner: Vec<String>,
    pub cortex: Vec<String>,
    pub verschieben: Vec<String>,
    /// PDF source rank per active Cortex that matches a single subject (`lern_core::quellenrang`).
    pub quellen_rang: std::collections::BTreeMap<String, lern_core::quellenrang::QuellenRang>,
}

pub fn baum_von(v: &Vault, vault: Id) -> lern_core::Result<Baum> {
    let ordner = dateien::ordner_liste(v, vault)?;
    let mut cortex = Vec::new();
    let mut verschieben = Vec::new();
    for o in std::iter::once("").chain(ordner.iter().map(String::as_str)) {
        let s = dateien::schalter(v, vault, o)?;
        if s.cortex && !o.is_empty() && !o.contains('/') {
            cortex.push(o.to_string());
        }
        if s.verschieben {
            verschieben.push(o.to_string());
        }
    }
    let dateien = dateien::dateien(v, vault)?;
    let mut quellen_rang = std::collections::BTreeMap::new();
    for c in &cortex {
        if let Some(fach) = lern_core::bretter::protokoll::fach_des_cortex(v, c)? {
            if let Ok(rang) = lern_core::quellenrang::lesen(v, &fach.to_string()) {
                quellen_rang.insert(c.clone(), rang);
                continue;
            }
        }
        // Cortex without a matching `Fach` (FB3468): read `hauptskriptum` from its Cortex entry
        // so every PDF inside an active Cortex can still be pinned as Prio 1 in the Explorer.
        let haupt = lern_core::cortex::lesen(v, vault, c)?
            .and_then(|eintrag| eintrag.angaben.hauptskriptum)
            .and_then(|id| dateien.iter().find(|d| d.kennung == id))
            .map(|d| d.pfad.clone());
        let quellen = haupt.clone().into_iter().collect();
        quellen_rang.insert(
            c.clone(),
            lern_core::quellenrang::QuellenRang {
                fach: String::new(),
                hauptskriptum: haupt,
                hat_leseplan: false,
                quellen,
            },
        );
    }
    Ok(Baum {
        dateien,
        ordner,
        cortex,
        verschieben,
        quellen_rang,
    })
}

/// The sync of the Explorer's symbol. `beim_start`: nobody watches, so `dateien::abgleichen` asks
/// `sync::auto_sperre` with the app's `testinstanz` first; a copy must never push to the real remote.
pub fn abgleich_von(
    state: &AppState,
    beim_start: bool,
    testinstanz: bool,
    melde: &mut dyn FnMut(&str, usize, usize),
) -> Result<Abgleich, String> {
    // Not the vault lock: Drive and the network may be slow. This one keeps a restore out.
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    let vault = aktueller_vault(state)?;
    Ok(dateien::abgleichen_mit(
        &vault,
        beim_start.then_some(testinstanz),
        melde,
    ))
}

/// Where the sync is, for the line beside the symbol: `schritt` as in `AbgleichFehler`, and the
/// files read while it reads the folders.
#[derive(Clone, Serialize)]
pub struct Abgleichstand {
    pub schritt: String,
    pub fertig: usize,
    pub gesamt: usize,
}

fn abgleich_log_text(a: &Abgleich) -> String {
    let mut text = a
        .zeiten
        .iter()
        .map(|z| format!("{} {} ms", z.schritt, z.ms))
        .collect::<Vec<_>>()
        .join(", ");
    if !a.fehler.is_empty() {
        let fehler = a
            .fehler
            .iter()
            .map(|f| format!("{}: {}", f.schritt, f.text))
            .collect::<Vec<_>>()
            .join("; ");
        if !text.is_empty() {
            text.push_str(" — ");
        }
        text.push_str(&format!("Fehler: {fehler}"));
    }
    text
}

#[tauri::command]
pub async fn dateien_abgleichen(
    app: tauri::AppHandle,
    auto: State<'_, AutoSync>,
    beim_start: bool,
    kanal: Channel<Abgleichstand>,
) -> Result<Abgleich, String> {
    let testinstanz = crate::sicherung::ist_testinstanz(&app);
    let h = app.clone();
    // Drive and git take minutes with many files: off the async workers, so the commands that
    // open a file meanwhile never queue behind it (#1113).
    let a = crate::tutor::blockierend(move || {
        abgleich_von(
            &h.state::<AppState>(),
            beim_start,
            testinstanz,
            &mut |schritt, fertig, gesamt| {
                // Every 50 files, as the band of `dateien_einlesen`.
                if fertig % 50 == 0 || fertig == gesamt {
                    let schritt = schritt.to_string();
                    let _ = kanal.send(Abgleichstand {
                        schritt,
                        fertig,
                        gesamt,
                    });
                }
            },
        )
    })
    .await?;
    // Where the time of a slow sync goes (SY1) and what failed (GF1): one line per run in the app
    // log, which a release build can send (no console there).
    if let Ok(v) = crate::aktueller_vault(&app.state::<AppState>()) {
        lern_core::applog::schreibe(
            &v,
            if beim_start {
                "Abgleich beim Start"
            } else {
                "Abgleich"
            },
            &abgleich_log_text(&a),
        );
    }
    // Like "Jetzt abgleichen": the sign shows the memory step's outcome instead of an old error.
    let fehler = a.fehler.iter().find(|f| f.schritt == "gedaechtnis");
    auto.senden(Botschaft::NachHand(fehler.map(|f| f.text.clone())));
    crate::index_wache_neu_scannen(&app.state::<AppState>());
    Ok(a)
}

/// Downloads one missing ("kommt noch") file from Google Drive via `rclone copy`; Google Docs
/// (`.gdoc`/`.gsheet`/`.gslides`) are exported as a sibling `.pdf`. Returns the downloaded file's ID.
#[tauri::command]
pub async fn dateien_herunterladen(
    app: tauri::AppHandle,
    vault: Id,
    datei: Id,
) -> Result<Id, AbgleichFehler> {
    let h = app.clone();
    crate::tutor::blockierend(move || {
        let state = h.state::<AppState>();
        let v = aktueller_vault(&state)?;
        let res = dateien::datei_herunterladen(&v, vault, datei);
        if let Ok(id) = res {
            if let Ok(pfad) = dateien::datei_pfad(&v, vault, id) {
                crate::index_pfad_aktualisieren(&state, v, pfad);
            }
        }
        Ok(res)
    })
    .await
    .map_err(|e| dateien::fehler_einordnen("drive", &e))?
}

#[tauri::command]
pub async fn dateien_vorschlaege(
    state: State<'_, AppState>,
    vault: Id,
) -> Result<Vec<Vorschlag>, String> {
    with_vault(&state, |v| dateien::vorschlaege(v, vault))
}

#[tauri::command]
pub async fn dateien_vorschlag_uebernehmen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
    art: String,
    cortex: Option<String>,
) -> Result<(), String> {
    with_vault(&state, |v| {
        dateien::vorschlag_uebernehmen(v, vault, datei, &art, cortex.as_deref())
    })
}

pub fn einordnen_von(
    state: &AppState,
    vault: Id,
    datei: Id,
    art: &str,
    cortex: Option<&str>,
) -> Result<(), String> {
    with_vault(state, |v| dateien::einordnen(v, vault, datei, art, cortex))
}

#[tauri::command]
pub async fn dateien_einordnen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
    art: String,
    cortex: Option<String>,
) -> Result<(), String> {
    einordnen_von(&state, vault, datei, &art, cortex.as_deref())
}

#[tauri::command]
pub async fn dateien_alle_zustimmen(
    state: State<'_, AppState>,
    vault: Id,
    ordner: Option<String>,
) -> Result<usize, String> {
    with_vault(&state, |v| {
        dateien::alle_zustimmen(v, vault, ordner.as_deref())
    })
}

pub fn verschieben_von(state: &AppState, vault: Id, datei: Id, nach: &str) -> Result<(), String> {
    let alt_pfad = aktueller_vault(state)
        .ok()
        .and_then(|v| dateien::datei_pfad(&v, vault, datei).ok());
    with_vault(state, |v| dateien::verschieben(v, vault, datei, nach))?;
    if let Ok(v) = aktueller_vault(state) {
        let neu_pfad = dateien::datei_pfad(&v, vault, datei).ok();
        let pfade: Vec<_> = [alt_pfad, neu_pfad].into_iter().flatten().collect();
        crate::index_pfade_aktualisieren(state, v, pfade);
    }
    Ok(())
}

#[tauri::command]
pub async fn dateien_verschieben(
    app: tauri::AppHandle,
    vault: Id,
    datei: Id,
    nach: String,
) -> Result<(), String> {
    crate::tutor::blockierend(move || {
        verschieben_von(&app.state::<AppState>(), vault, datei, &nach)
    })
    .await
}

pub(crate) fn hineinlegen_erlaubt(
    state: &AppState,
    abwurf: &crate::AbwurfPfade,
    vault: Id,
    quelle: &Path,
    ordner: &str,
) -> Result<Id, String> {
    let echt = crate::erlaubter_abwurf_pfad(state, abwurf, quelle)?;
    let id = with_vault(state, |v| dateien::hineinlegen(v, vault, &echt, ordner))?;
    if let Ok(v) = aktueller_vault(state) {
        if let Ok(pfad) = dateien::datei_pfad(&v, vault, id) {
            crate::index_pfad_aktualisieren(state, v, pfad);
        }
    }
    Ok(id)
}

/// A file dropped in from outside the app: copied into `ordner`, the original stays.
#[tauri::command]
pub async fn dateien_hineinlegen(
    app: tauri::AppHandle,
    vault: Id,
    quelle: String,
    ordner: String,
) -> Result<Id, String> {
    crate::tutor::blockierend(move || {
        hineinlegen_erlaubt(
            &app.state::<AppState>(),
            &app.state::<crate::AbwurfPfade>(),
            vault,
            Path::new(&quelle),
            &ordner,
        )
    })
    .await
}

#[tauri::command]
pub async fn dateien_baum(state: State<'_, AppState>, vault: Id) -> Result<Baum, String> {
    with_vault_blocking(&state, move |v| baum_von(v, vault).map_err(core_err)).await
}

/// The bytes of a file (a PDF for `PdfFenster`), without a JSON detour.
#[tauri::command]
pub async fn dateien_lesen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<tauri::ipc::Response, String> {
    with_vault_blocking(&state, move |v| {
        lern_core::absturz::setze_breadcrumb(v, "pdf_oeffnen");
        dateien::lies(v, vault, datei).map_err(core_err)
    })
    .await
    .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn dateien_meta(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<crate::pruefungsbereich::DateiMeta, String> {
    let (mtime_ms, groesse) = with_vault_blocking(&state, move |v| {
        dateien::meta(v, vault, datei).map_err(core_err)
    })
    .await?;
    Ok(crate::pruefungsbereich::DateiMeta { mtime_ms, groesse })
}

#[tauri::command]
pub async fn dateien_pdf_schreiben(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    use crate::pruefungsbereich::{kopf, roh_pdf_bytes};
    let id = |name| crate::parse_id(&kopf(request.headers(), name)?);
    let (vault, datei) = (id("vault")?, id("datei")?);
    let bytes = roh_pdf_bytes(&datei.to_string(), request.body())?.to_vec();
    let stand = kopf(request.headers(), "stand")?;
    with_vault_blocking(&state, move |v| {
        dateien::pdf_schreiben(v, vault, datei, &bytes, &stand).map_err(core_err)
    })
    .await
}

#[tauri::command]
pub async fn dateien_pdf_notizen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<Vec<lern_core::pdf_notizen::Notiz>, String> {
    with_vault(&state, |v| dateien::pdf_notizen(v, vault, datei))
}

#[tauri::command]
pub async fn dateien_pdf_notiz_setzen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
    seite: u32,
    x: f64,
    y: f64,
    text: String,
) -> Result<(lern_core::pdf_notizen::Notiz, Option<String>), String> {
    with_vault(&state, |v| {
        dateien::pdf_notiz_setzen(v, vault, datei, seite, (x, y), &text)
    })
}

#[tauri::command]
pub async fn dateien_pdf_notiz_bearbeiten(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
    notiz: String,
    text: String,
) -> Result<(lern_core::pdf_notizen::Notiz, Option<String>), String> {
    with_vault(&state, |v| {
        dateien::pdf_notiz_bearbeiten(v, vault, datei, &notiz, &text)
    })
}

#[tauri::command]
pub async fn dateien_pdf_notiz_loeschen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
    notiz: String,
) -> Result<(), String> {
    with_vault(&state, |v| {
        dateien::pdf_notiz_loeschen(v, vault, datei, &notiz)
    })
}

#[tauri::command]
pub async fn dateien_text_lesen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<String, String> {
    with_vault_blocking(&state, move |v| {
        dateien::text_lesen(v, vault, datei).map_err(core_err)
    })
    .await
}

#[tauri::command]
pub async fn dateien_lektion(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<lern_core::lektion::LektionInhalt, String> {
    with_vault_blocking(&state, move |v| {
        lern_core::lektion::lesen_datei(v, vault, datei).map_err(core_err)
    })
    .await
}

pub fn text_schreiben_von(
    state: &AppState,
    vault: Id,
    datei: Id,
    vorher: &str,
    text: &str,
) -> Result<(), String> {
    crate::schutz::pruefe_text(text)?;
    with_vault(state, |v| {
        dateien::text_schreiben(v, vault, datei, vorher, text)
    })?;
    if let Ok(v) = aktueller_vault(state) {
        if let Ok(pfad) = dateien::datei_pfad(&v, vault, datei) {
            crate::index_pfad_aktualisieren(state, v, pfad);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn dateien_text_schreiben(
    app: tauri::AppHandle,
    vault: Id,
    datei: Id,
    vorher: String,
    text: String,
) -> Result<(), String> {
    crate::tutor::blockierend(move || {
        text_schreiben_von(&app.state::<AppState>(), vault, datei, &vorher, &text)
    })
    .await
}

pub fn notiz_anlegen_von(state: &AppState, vault: Id, pfad: &str) -> Result<Id, String> {
    let id = with_vault(state, |v| dateien::notiz_anlegen(v, vault, pfad))?;
    if let Ok(v) = aktueller_vault(state) {
        if let Ok(ziel) = dateien::datei_pfad(&v, vault, id) {
            crate::index_pfad_aktualisieren(state, v, ziel);
        }
    }
    Ok(id)
}

#[tauri::command]
pub async fn dateien_notiz_anlegen(
    app: tauri::AppHandle,
    vault: Id,
    pfad: String,
) -> Result<Id, String> {
    crate::tutor::blockierend(move || notiz_anlegen_von(&app.state::<AppState>(), vault, &pfad))
        .await
}

#[tauri::command]
pub async fn dateien_ordner_anlegen(
    state: State<'_, AppState>,
    vault: Id,
    pfad: String,
) -> Result<(), String> {
    with_vault(&state, |v| dateien::ordner_anlegen(v, vault, &pfad))
}

#[tauri::command]
pub async fn dateien_geoeffnet(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<(), String> {
    with_vault(&state, |v| dateien::geoeffnet(v, vault, datei))
}

/// Resolves a known regular file inside a configured Datei-Vault for opening externally (#2417).
pub fn datei_pfad_von(
    state: &AppState,
    vault: Id,
    datei: Id,
) -> Result<std::path::PathBuf, String> {
    with_vault(state, |v| dateien::datei_pfad(v, vault, datei))
}

/// Opens a known regular file inside a Datei-Vault in the OS default application (#2417).
/// Path resolution and vault boundary checks happen exclusively on the Rust side.
#[tauri::command]
pub async fn dateien_extern_oeffnen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<(), String> {
    let pfad = datei_pfad_von(&state, vault, datei)?;
    app.opener()
        .open_path(pfad.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
fn zeige_mit_fallback<E: std::fmt::Display>(
    pfad: &std::path::Path,
    reveal: impl FnOnce(&std::path::Path) -> Result<(), E>,
    open_dir: impl FnOnce(&std::path::Path) -> Result<(), E>,
) -> Result<(), String> {
    match reveal(pfad) {
        Ok(()) => Ok(()),
        Err(e) => match pfad.parent().filter(|p| !p.as_os_str().is_empty()) {
            Some(ordner) => open_dir(ordner).map_err(|e2| e2.to_string()),
            None => Err(e.to_string()),
        },
    }
}

/// Reveals a known regular file inside a Datei-Vault in the system file manager (FB2549).
/// Uses `tauri-plugin-opener` (no shell invocation); path checks stay on the Rust side.
#[tauri::command]
pub async fn dateien_im_ordner_anzeigen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<(), String> {
    let pfad = datei_pfad_von(&state, vault, datei)?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(any(
            target_os = "linux",
            target_os = "dragonfly",
            target_os = "freebsd",
            target_os = "netbsd",
            target_os = "openbsd"
        ))]
        {
            // Fall back to opening the parent folder when D-Bus FileManager1/portal is unavailable.
            zeige_mit_fallback(
                &pfad,
                |p| app.opener().reveal_item_in_dir(p),
                |dir| app.opener().open_path(dir.to_string_lossy(), None::<&str>),
            )
        }
        #[cfg(not(any(
            target_os = "linux",
            target_os = "dragonfly",
            target_os = "freebsd",
            target_os = "netbsd",
            target_os = "openbsd"
        )))]
        {
            app.opener()
                .reveal_item_in_dir(&pfad)
                .map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn dateien_schalter(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
) -> Result<OrdnerSchalter, String> {
    with_vault(&state, |v| dateien::schalter(v, vault, &ordner))
}

/// "Ordner einordnen lassen": one call for one folder, only on a click, on the connection of the
/// guided tutor's configured provider with its fast model (falling back to normal). Shares the
/// tutor's slot, so two folders never run at once. Returns proposals only; each file is filed by
/// `dateien_einordnen_bestaetigen`.
#[tauri::command]
pub async fn dateien_einordnen_vorschlagen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    vault: Id,
    ordner: String,
) -> Result<Eingeordnet, String> {
    let gedaechtnis = aktueller_vault(&state)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let auftrag = einordnen::auftrag(&gedaechtnis, vault, &ordner).map_err(|e| e.to_string())?;
    let v = verbindungen::fuer_schnell(&app)?;
    let modell = einordnen_modell(&v);
    let motor =
        verbindungen::motor_fuer(&app, &tutor, &v, modell, "low", EINORDNEN_MAX_TOKENS, false)
            .await?;
    einordnen_vorschlagen(&motor, &gedaechtnis, &auftrag)
        .await
        .map_err(|e| e.to_string())
}

fn einordnen_modell(v: &lern_core::verbindungen::Verbindung) -> String {
    if v.modelle.schnell.trim().is_empty() {
        v.modelle.normal.clone()
    } else {
        v.modelle.schnell.clone()
    }
}

/// The user's yes to one proposal of Claude; `geaendert` if they changed it first.
#[tauri::command]
pub async fn dateien_einordnen_bestaetigen(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
    art: String,
    herkunft: Option<String>,
    geaendert: bool,
) -> Result<(), String> {
    with_vault(&state, |v| {
        dateien::claude_uebernehmen(v, vault, datei, &art, herkunft.as_deref(), geaendert)
    })
}

/// Where a click on `[[ziel]]` in file `von` goes; `None` if no file of that name is there.
#[tauri::command]
pub async fn dateien_verweis(
    state: State<'_, AppState>,
    vault: Id,
    von: Id,
    ziel: String,
) -> Result<Option<Id>, String> {
    with_vault(&state, |v| dateien::verweis_ziel(v, vault, von, &ziel))
}

#[tauri::command]
pub async fn dateien_rueckverweise(
    state: State<'_, AppState>,
    vault: Id,
    datei: Id,
) -> Result<Vec<Datei>, String> {
    with_vault(&state, |v| dateien::rueckverweise(v, vault, datei))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::verbindungen::{Modelle, Verbindung, ART_GOOGLE_API};
    use lern_core::Vault;

    #[test]
    fn cortexe_auf_geraet_reads_active_cortices_without_scanning_disk() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "T3", Schalter::Cortex, true).unwrap();
        dateien::schalter_setzen(&v, vid, "Optik", Schalter::Cortex, true).unwrap();

        // Even if the drive root is unavailable on disk right now, reading active cortices from
        // the memory log stays fast and does not walk the filesystem (#2382).
        drop(drive);
        assert_eq!(cortexe_auf_geraet(&v).unwrap(), vec!["Optik", "T3"]);
    }

    #[test]
    fn einordnen_modell_faellt_auf_normal_zurueck_wenn_schnell_leer() {
        let mut v = Verbindung {
            id: "g".into(),
            name: "Gemini".into(),
            art: ART_GOOGLE_API.into(),
            schluessel: None,
            modelle: Modelle {
                normal: "gemini-3.5-pro".into(),
                schnell: "   ".into(),
                ..Default::default()
            },
            rest: Default::default(),
        };
        assert_eq!(einordnen_modell(&v), "gemini-3.5-pro");
        v.modelle.schnell = "gemini-3.5-flash".into();
        assert_eq!(einordnen_modell(&v), "gemini-3.5-flash");
    }

    #[test]
    fn pruefe_drive_befehl_allows_only_safe_sync_commands() {
        let v = |xs: &[&str]| xs.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();
        for gut in [
            &[][..],
            &[
                "systemctl",
                "--user",
                "start",
                "rclone-gdrive-bisync.service",
            ][..],
            &["rclone", "bisync", "gdrive:Uni", "/uni"][..],
            &["rclone", "bisync", "/uni", "gdrive:Uni"][..],
            &["rclone", "copy", "my_drive-1:Ordner/Sub", "/home/user/Uni"][..],
            &["rclone.exe", "sync", "gdrive:Uni", "C:\\Uni"][..],
            &["rclone.exe", "sync", "gdrive:", "C:/Uni"][..],
        ] {
            assert!(pruefe_drive_befehl(&v(gut)).is_ok(), "{gut:?}");
        }

        for boese in [
            &["bash", "-c", "id"][..],
            &["/bin/sh", "-c", "id"][..],
            &["systemctl", "--user", "start", "--exec=x.service"][..],
            &["systemctl", "start", "foo.service"][..],
            &["rclone", "rcd"][..],
            // Any rclone option is rejected (allowlist, not blocklist)
            &["rclone", "bisync", "--password-command=id", "a:x", "/uni"][..],
            &[
                "rclone",
                "bisync",
                "--config",
                "/tmp/evil.conf",
                "a:x",
                "/uni",
            ][..],
            &["rclone", "copy", "--rc-addr=0.0.0.0", "a:x", "/uni"][..],
            &[
                "rclone",
                "sync",
                "--sftp-ssh=sh -c id",
                "gdrive:Uni",
                "/uni",
            ][..],
            &[
                "rclone",
                "copy",
                "--webdav-bearer-token-command=id",
                "gdrive:Uni",
                "/uni",
            ][..],
            &[
                "rclone",
                "bisync",
                "gdrive:Uni",
                "/uni",
                "--drive-skip-gdocs",
            ][..],
            &["rclone", "sync", "-v", "gdrive:Uni", "/uni"][..],
            // Connection-string remotes and invalid remote prefixes
            &["rclone", "sync", ":sftp,host=evil.example:/", "/uni"][..],
            &["rclone", "copy", ":http,url=https://evil.example:", "/uni"][..],
            &["rclone", "sync", "gdrive,root_folder_id=x:Uni", "/uni"][..],
            &["rclone", "sync", "sftp,ssh=id:/", "/uni"][..],
            &["rclone", "sync", "bad.remote:Uni", "/uni"][..],
            // Wrong argument counts
            &["rclone", "sync"][..],
            &["rclone", "sync", "gdrive:Uni"][..],
            &["rclone", "sync", "gdrive:Uni", "/uni", "/extra"][..],
            // Missing remote or two remotes
            &["rclone", "sync", "/etc/passwd", "/tmp/out"][..],
            &["rclone", "sync", "gdrive:A", "other:B"][..],
            &["rclone.exe", "sync", "C:\\A", "D:\\B"][..],
        ] {
            assert!(pruefe_drive_befehl(&v(boese)).is_err(), "{boese:?}");
        }
    }

    #[test]
    fn sync_log_line_includes_timings_and_failures() {
        let mut a = Abgleich {
            zeit: "2026-12-07T10:00:00+01:00".into(),
            neu: vec![],
            fehler: vec![],
            gedaechtnis_aus: None,
            zeiten: vec![
                lern_core::dateien::AbgleichZeit {
                    schritt: "drive".into(),
                    ms: 4,
                },
                lern_core::dateien::AbgleichZeit {
                    schritt: "gedaechtnis".into(),
                    ms: 3266,
                },
            ],
        };
        assert_eq!(abgleich_log_text(&a), "drive 4 ms, gedaechtnis 3266 ms");
        a.fehler.push(lern_core::dateien::fehler_einordnen(
            "drive",
            "no such host",
        ));
        assert_eq!(
            abgleich_log_text(&a),
            "drive 4 ms, gedaechtnis 3266 ms — Fehler: drive: no such host"
        );
    }

    #[test]
    fn lists_top_level_folders_without_hidden_ones() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        Vault::init(&gedaechtnis).unwrap();
        let ordner = tmp.path().join("uni");
        for d in ["09-Theorie III", "00_Inbox/tief", ".versteckt"] {
            std::fs::create_dir_all(ordner.join(d)).unwrap();
        }
        std::fs::write(ordner.join("lose.pdf"), b"x").unwrap();
        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        let id = with_vault(&state, |v| dateien::einrichten(v, &ordner))
            .unwrap()
            .id;
        assert_eq!(
            ordner_von(&state, id).unwrap(),
            ["00_Inbox", "09-Theorie III"]
        );
        assert!(ordner_von(&state, Id::new()).is_err());

        with_vault(&state, |v| {
            dateien::schalter_setzen(v, id, "09-Theorie III", Schalter::Cortex, true)
        })
        .unwrap();
        let baum = with_vault(&state, |v| baum_von(v, id)).unwrap();
        assert_eq!(baum.cortex, ["09-Theorie III"]);
        assert!(
            baum.ordner.contains(&"00_Inbox/tief".to_string()),
            "empty folders are shown"
        );
        assert!(baum.verschieben.is_empty(), "moving is off by default");
        with_vault(&state, |v| {
            dateien::schalter_setzen(v, id, "00_Inbox", Schalter::Verschieben, true)
        })
        .unwrap();
        let baum = with_vault(&state, |v| baum_von(v, id)).unwrap();
        assert_eq!(baum.verschieben, ["00_Inbox", "00_Inbox/tief"]);
    }

    #[test]
    fn the_sync_at_start_never_pushes_from_a_test_instance_or_a_live_copy() {
        let git = |dir: &Path, args: &[&str]| {
            let ok = std::process::Command::new("git")
                .args(args)
                .current_dir(dir)
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        let tmp = tempfile::tempdir().unwrap();
        let remote = tmp.path().join("remote.git");
        std::fs::create_dir(&remote).unwrap();
        git(&remote, &["init", "--bare", "-q"]);
        let root = tmp.path().join("vault");
        let v = Vault::init(&root).unwrap();
        v.set_device("pc").unwrap();
        git(&root, &["init", "-q"]);
        git(
            &root,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        dateien::drive_befehl_setzen(&v, &[]).unwrap();
        let state = AppState::default();
        open_vault(&state, &root).unwrap();
        let im_remote = || {
            std::process::Command::new("git")
                .args(["log", "--all", "--oneline"])
                .current_dir(&remote)
                .output()
                .unwrap()
                .stdout
        };

        let a = abgleich_von(&state, true, true, &mut |_, _, _| {}).unwrap();
        assert_eq!(
            a.gedaechtnis_aus,
            Some(lern_core::sync::AutoAus::Testinstanz)
        );
        std::fs::write(tmp.path().join(lern_core::sync::LIVE_MARKE), "/echt\n").unwrap();
        let b = abgleich_von(&state, true, false, &mut |_, _, _| {}).unwrap();
        assert_eq!(b.gedaechtnis_aus, Some(lern_core::sync::AutoAus::LiveKopie));
        assert!(im_remote().is_empty(), "nothing reached the remote");
        assert!(a.fehler.is_empty() && b.fehler.is_empty());
    }

    #[test]
    fn a_file_opens_while_a_slow_sync_runs() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        Vault::init(&gedaechtnis).unwrap();
        let ordner = tmp.path().join("uni");
        for i in 0..200 {
            std::fs::create_dir_all(ordner.join("T3")).unwrap();
            std::fs::write(ordner.join(format!("T3/Blatt {i}.pdf")), b"%PDF").unwrap();
        }
        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        let id = with_vault(&state, |v| dateien::einrichten(v, &ordner))
            .unwrap()
            .id;
        // A slow Drive: the sync holds `git_lauf` for two seconds.
        let langsam = ["sleep".to_string(), "2".to_string()];
        with_vault(&state, |v| dateien::drive_befehl_setzen(v, &langsam)).unwrap();
        with_vault(&state, |v| dateien::einlesen(v, id)).unwrap();
        let datei = with_vault(&state, |v| dateien::dateien(v, id)).unwrap()[0].kennung;
        let (los, drive) = std::sync::mpsc::channel();
        std::thread::scope(|s| {
            let lauf = s.spawn(|| {
                let mut stand = Vec::new();
                abgleich_von(&state, false, true, &mut |schritt, f, g| {
                    stand.push((schritt.to_string(), f, g));
                    if schritt == "drive" {
                        los.send(()).unwrap();
                    }
                })
                .map(|_| stand)
            });
            drive.recv().unwrap();
            let start = std::time::Instant::now();
            let bytes = with_vault(&state, |v| dateien::lies(v, id, datei)).unwrap();
            assert_eq!(bytes, b"%PDF");
            assert!(
                start.elapsed() < std::time::Duration::from_secs(1),
                "opening waited for the sync"
            );
            assert!(!lauf.is_finished(), "the sync still runs");
            let stand = lauf.join().unwrap().unwrap();
            assert_eq!(stand.last(), Some(&("einlesen".to_string(), 200, 200)));
        });
    }

    #[test]
    fn reclassifies_an_already_filed_file() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        Vault::init(&gedaechtnis).unwrap();
        let ordner = tmp.path().join("uni");
        std::fs::create_dir_all(ordner.join("T3")).unwrap();
        std::fs::write(ordner.join("T3/Notiz.md"), "x").unwrap();
        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        let vault = with_vault(&state, |v| dateien::einrichten(v, &ordner))
            .unwrap()
            .id;
        with_vault(&state, |v| {
            dateien::schalter_setzen(v, vault, "T3", Schalter::Cortex, true)
        })
        .unwrap();
        with_vault(&state, |v| dateien::einlesen(v, vault)).unwrap();
        let datei = with_vault(&state, |v| baum_von(v, vault)).unwrap().dateien[0].kennung;

        einordnen_von(&state, vault, datei, "notiz", Some("T3")).unwrap();
        einordnen_von(&state, vault, datei, "skript", Some("T3")).unwrap();
        let nachher = with_vault(&state, |v| baum_von(v, vault)).unwrap();
        assert_eq!(nachher.dateien[0].art.as_deref(), Some("skript"));
        assert_eq!(nachher.dateien[0].cortex.as_deref(), Some("T3"));
        assert!(einordnen_von(&state, vault, datei, "quatsch", None).is_err());
    }

    #[test]
    fn datei_pfad_von_resolves_local_file_and_rejects_unknown_or_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        Vault::init(&gedaechtnis).unwrap();
        let ordner = tmp.path().join("uni");
        std::fs::create_dir_all(ordner.join("T3")).unwrap();
        std::fs::write(ordner.join("T3/Blatt.pdf"), b"%PDF").unwrap();
        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        let vault = with_vault(&state, |v| dateien::einrichten(v, &ordner))
            .unwrap()
            .id;
        with_vault(&state, |v| dateien::einlesen(v, vault)).unwrap();
        let datei = with_vault(&state, |v| baum_von(v, vault)).unwrap().dateien[0].kennung;

        let pfad = datei_pfad_von(&state, vault, datei).unwrap();
        assert!(pfad.is_absolute());
        assert!(!pfad.to_string_lossy().starts_with(r"\\?\"));
        assert_eq!(
            std::fs::canonicalize(&pfad).unwrap(),
            std::fs::canonicalize(ordner.join("T3/Blatt.pdf")).unwrap()
        );
        assert!(datei_pfad_von(&state, vault, Id::new()).is_err());

        std::fs::remove_file(ordner.join("T3/Blatt.pdf")).unwrap();
        assert!(datei_pfad_von(&state, vault, datei).is_err());
    }

    #[cfg(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ))]
    #[test]
    fn zeige_mit_fallback_opens_parent_only_when_reveal_fails() {
        let pfad = std::path::Path::new("/tmp/uni/Blatt.pdf");
        let mut fallback = None;
        zeige_mit_fallback(
            pfad,
            |_| Ok::<(), &str>(()),
            |dir| {
                fallback = Some(dir.to_path_buf());
                Ok(())
            },
        )
        .unwrap();
        assert!(fallback.is_none());

        zeige_mit_fallback(
            pfad,
            |_| Err("kein dbus"),
            |dir| {
                fallback = Some(dir.to_path_buf());
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(fallback.as_deref(), Some(std::path::Path::new("/tmp/uni")));

        let err =
            zeige_mit_fallback(pfad, |_| Err("kein dbus"), |_| Err("kein xdg-open")).unwrap_err();
        assert_eq!(err, "kein xdg-open");

        let root_err = zeige_mit_fallback(
            std::path::Path::new("/"),
            |_| Err("kein dbus"),
            |_| Err("darf nicht laufen"),
        )
        .unwrap_err();
        assert_eq!(root_err, "kein dbus");
    }

    #[test]
    fn baum_includes_subject_quellen_rang_for_matching_cortex() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        let v = Vault::init(&gedaechtnis).unwrap();
        v.set_device("pc").unwrap();
        let fach =
            lern_core::objekte::create(&v, lern_core::objekte::Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        std::fs::write(
            fach.path.parent().unwrap().join(lern_core::leseplan::DATEI),
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {fach_id}\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: 09-Optik/Skript.pdf#page=1\n- nr: '2'\n  titel: Zwei\n  link: 09-Optik/Klausur.pdf#page=2\n---\n"
            ),
        )
        .unwrap();
        let ordner = tmp.path().join("uni");
        std::fs::create_dir_all(ordner.join("09-Optik")).unwrap();
        std::fs::write(ordner.join("09-Optik/Skript.pdf"), b"%PDF").unwrap();
        std::fs::write(ordner.join("09-Optik/Klausur.pdf"), b"%PDF").unwrap();
        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        let vault = with_vault(&state, |v| dateien::einrichten(v, &ordner))
            .unwrap()
            .id;
        with_vault(&state, |v| {
            dateien::schalter_setzen(v, vault, "09-Optik", Schalter::Cortex, true)
        })
        .unwrap();
        with_vault(&state, |v| dateien::einlesen(v, vault)).unwrap();

        let start = with_vault(&state, |v| baum_von(v, vault)).unwrap();
        let rang = start.quellen_rang.get("09-Optik").unwrap();
        assert_eq!(rang.fach, fach_id);
        assert_eq!(
            rang.quellen,
            ["09-Optik/Skript.pdf", "09-Optik/Klausur.pdf"]
        );
        assert_eq!(rang.hauptskriptum, None);

        crate::cortex::quellen_rang_setzen_von(
            &state,
            &fach_id,
            &["09-Optik/Klausur.pdf".into(), "09-Optik/Skript.pdf".into()],
            Some("09-Optik/Klausur.pdf"),
        )
        .unwrap();

        let nachher = with_vault(&state, |v| baum_von(v, vault)).unwrap();
        let rang_nach = nachher.quellen_rang.get("09-Optik").unwrap();
        assert_eq!(
            rang_nach.hauptskriptum.as_deref(),
            Some("09-Optik/Klausur.pdf")
        );
        assert_eq!(
            rang_nach.quellen,
            ["09-Optik/Klausur.pdf", "09-Optik/Skript.pdf"]
        );
    }

    #[test]
    fn baum_includes_cortex_hauptskriptum_without_matching_fach_and_updates_it() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        let v = Vault::init(&gedaechtnis).unwrap();
        v.set_device("pc").unwrap();
        let ordner = tmp.path().join("uni");
        std::fs::create_dir_all(ordner.join("09-Theoretische Physik III/Vorlesungsskript"))
            .unwrap();
        std::fs::write(
            ordner.join("09-Theoretische Physik III/Vorlesungsskript/TIII__Quantenmechanik.pdf"),
            b"%PDF",
        )
        .unwrap();
        std::fs::write(
            ordner.join("09-Theoretische Physik III/Backup.original.pdf"),
            b"%PDF",
        )
        .unwrap();
        std::fs::create_dir_all(ordner.join("00_Inbox")).unwrap();
        std::fs::write(ordner.join("00_Inbox/Lose.pdf"), b"%PDF").unwrap();
        let vault = dateien::einrichten(&v, &ordner).unwrap().id;
        dateien::schalter_setzen(
            &v,
            vault,
            "09-Theoretische Physik III",
            Schalter::Cortex,
            true,
        )
        .unwrap();
        dateien::einlesen(&v, vault).unwrap();

        let start = baum_von(&v, vault).unwrap();
        let rang = start
            .quellen_rang
            .get("09-Theoretische Physik III")
            .expect("active Cortex without Fach must still appear in quellen_rang");
        assert_eq!(rang.fach, "");
        assert_eq!(rang.hauptskriptum, None);
        assert!(rang.quellen.is_empty());

        let skript = start
            .dateien
            .iter()
            .find(|d| d.pfad.ends_with("TIII__Quantenmechanik.pdf"))
            .unwrap();
        let gesetzt = cortex_hauptskriptum_setzen_von(
            &v,
            vault,
            "09-Theoretische Physik III",
            Some(skript.kennung),
        )
        .unwrap();
        assert_eq!(
            gesetzt.hauptskriptum.as_deref(),
            Some("09-Theoretische Physik III/Vorlesungsskript/TIII__Quantenmechanik.pdf")
        );
        assert_eq!(
            gesetzt.quellen,
            ["09-Theoretische Physik III/Vorlesungsskript/TIII__Quantenmechanik.pdf"]
        );

        let nachher = baum_von(&v, vault).unwrap();
        let rang_nach = nachher
            .quellen_rang
            .get("09-Theoretische Physik III")
            .unwrap();
        assert_eq!(rang_nach.hauptskriptum, gesetzt.hauptskriptum);
        assert_eq!(rang_nach.quellen, gesetzt.quellen);

        let backup = start
            .dateien
            .iter()
            .find(|d| d.pfad.ends_with("Backup.original.pdf"))
            .unwrap();
        assert!(cortex_hauptskriptum_setzen_von(
            &v,
            vault,
            "09-Theoretische Physik III",
            Some(backup.kennung)
        )
        .is_err());

        // Subfolder paths (inheriting the Cortex switch) and path traversal must be rejected.
        assert!(cortex_hauptskriptum_setzen_von(
            &v,
            vault,
            "09-Theoretische Physik III/Vorlesungsskript",
            Some(skript.kennung)
        )
        .is_err());
        assert!(cortex_hauptskriptum_setzen_von(&v, vault, "..", Some(skript.kennung)).is_err());
        assert!(cortex_hauptskriptum_setzen_von(&v, vault, "", Some(skript.kennung)).is_err());

        // PDFs outside this Cortex folder (e.g. `00_Inbox/`) must be rejected.
        let lose = start
            .dateien
            .iter()
            .find(|d| d.pfad == "00_Inbox/Lose.pdf")
            .unwrap();
        assert!(cortex_hauptskriptum_setzen_von(
            &v,
            vault,
            "09-Theoretische Physik III",
            Some(lose.kennung)
        )
        .is_err());

        let geleert =
            cortex_hauptskriptum_setzen_von(&v, vault, "09-Theoretische Physik III", None).unwrap();
        assert_eq!(geleert.hauptskriptum, None);
        assert!(geleert.quellen.is_empty());
    }

    #[test]
    fn cortex_auffrischen_discovers_new_file_on_disk_and_keeps_manual_settings() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        let v = Vault::init(&gedaechtnis).unwrap();
        v.set_device("pc").unwrap();

        let ordner = tmp.path().join("uni");
        std::fs::create_dir_all(ordner.join("Elektrostatik")).unwrap();
        std::fs::write(ordner.join("Elektrostatik/Skript.pdf"), b"%PDF-1.4").unwrap();

        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        let vault = with_vault(&state, |v| dateien::einrichten(v, &ordner))
            .unwrap()
            .id;
        with_vault(&state, |v| dateien::einlesen(v, vault)).unwrap();

        let erste_durchsicht = with_vault(&state, |v| {
            lern_core::cortex::durchsehen(v, vault, "Elektrostatik")
        })
        .unwrap();
        let skript_id = erste_durchsicht.dateien[0].kennung;
        let angaben = lern_core::cortex::Angaben {
            art: "fach".into(),
            hauptskriptum: Some(skript_id),
            relevant: vec![skript_id],
            ..Default::default()
        };
        with_vault(&state, |v| {
            lern_core::cortex::einrichten(v, vault, "Elektrostatik", angaben)
        })
        .unwrap();

        // Drop a new file on disk after setup without calling `einlesen` first.
        std::fs::write(ordner.join("Elektrostatik/Blatt-01.pdf"), b"%PDF-1.4").unwrap();

        let res = tauri::async_runtime::block_on(cortex_auffrischen_von(
            &state,
            vault,
            "Elektrostatik".into(),
        ))
        .unwrap();
        assert_eq!(res.neue_dateien.len(), 1);
        assert_eq!(res.neue_dateien[0].pfad, "Elektrostatik/Blatt-01.pdf");
        assert_eq!(res.cortex.angaben.hauptskriptum, Some(skript_id));
        assert!(res
            .cortex
            .angaben
            .relevant
            .contains(&res.neue_dateien[0].kennung));

        // Second refresh must be idempotent.
        let nochmal = tauri::async_runtime::block_on(cortex_auffrischen_von(
            &state,
            vault,
            "Elektrostatik".into(),
        ))
        .unwrap();
        assert!(nochmal.neue_dateien.is_empty());
    }

    #[test]
    fn hineinlegen_erlaubt_blocks_arbitrary_host_paths_and_allows_drop_or_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        let v = Vault::init(&gedaechtnis).unwrap();
        v.set_device("pc").unwrap();

        let ordner = tmp.path().join("uni");
        std::fs::create_dir_all(ordner.join("00_Inbox")).unwrap();
        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        let vault = with_vault(&state, |v| dateien::einrichten(v, &ordner))
            .unwrap()
            .id;

        let draussen = tempfile::tempdir().unwrap();
        let fremd = draussen.path().join("geheim.txt");
        std::fs::write(&fremd, b"geheim").unwrap();
        let abwurf = crate::AbwurfPfade::default();

        // Arbitrary host path outside vault and not dropped: refused, nothing copied.
        assert!(hineinlegen_erlaubt(&state, &abwurf, vault, &fremd, "00_Inbox").is_err());
        assert!(!ordner.join("00_Inbox/geheim.txt").exists());

        // Non-existent path: refused.
        assert!(hineinlegen_erlaubt(
            &state,
            &abwurf,
            vault,
            &draussen.path().join("fehlt.txt"),
            "00_Inbox"
        )
        .is_err());

        // Symlink inside Datei-Vault pointing outside vault: refused via canonicalize.
        #[cfg(unix)]
        {
            let link = ordner.join("link-raus.txt");
            std::os::unix::fs::symlink(&fremd, &link).unwrap();
            assert!(hineinlegen_erlaubt(&state, &abwurf, vault, &link, "00_Inbox").is_err());
            assert!(!ordner.join("00_Inbox/geheim.txt").exists());
            assert!(!ordner.join("00_Inbox/link-raus.txt").exists());
        }

        // File inside vault: allowed without drop.
        let im_vault = gedaechtnis.join("notiz.md");
        std::fs::write(&im_vault, b"# Notiz").unwrap();
        assert!(hineinlegen_erlaubt(&state, &abwurf, vault, &im_vault, "00_Inbox").is_ok());
        assert!(ordner.join("00_Inbox/notiz.md").is_file());

        // File outside vault after native OS drag-drop: allowed.
        abwurf.merken(std::slice::from_ref(&fremd));
        assert!(hineinlegen_erlaubt(&state, &abwurf, vault, &fremd, "00_Inbox").is_ok());
        assert_eq!(
            std::fs::read(ordner.join("00_Inbox/geheim.txt")).unwrap(),
            b"geheim"
        );
    }

    #[test]
    fn dateien_notiz_speichern_verschieben_und_import_aktualisieren_such_index_sofort() {
        let tmp = tempfile::tempdir().unwrap();
        let gedaechtnis = tmp.path().join("vault");
        let v = Vault::init(&gedaechtnis).unwrap();
        v.set_device("pc").unwrap();
        std::fs::create_dir_all(gedaechtnis.join("notizen")).unwrap();
        std::fs::create_dir_all(gedaechtnis.join("archiv")).unwrap();

        let state = AppState::default();
        open_vault(&state, &gedaechtnis).unwrap();
        *state.such_index.lock().unwrap() = Some(lern_core::index::Index::open(&v).unwrap());

        // Datei-Vault rooted at the Gedächtnis-Vault so created/saved/moved/imported notes are indexed.
        let dv = with_vault(&state, |vault| dateien::einrichten(vault, &gedaechtnis))
            .unwrap()
            .id;

        let note_id = notiz_anlegen_von(&state, dv, "notizen/idx03.md").unwrap();
        let start = std::time::Instant::now();
        text_schreiben_von(
            &state,
            dv,
            note_id,
            "",
            "# Wellenpaket\nWellenpaket_IDX03 Dispersion\n",
        )
        .unwrap();

        let budget = std::time::Duration::from_millis(250);
        let treffer = loop {
            let hits = state
                .such_index
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .search_fast("Wellenpaket_IDX03", 10)
                .unwrap();
            if hits.iter().any(|h| h.pfad == "notizen/idx03.md") {
                break hits;
            }
            assert!(
                start.elapsed() < budget,
                "Notiz-Text nach text_schreiben nicht innerhalb {budget:?} im such_index"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        assert_eq!(treffer[0].pfad, "notizen/idx03.md");

        // Moving removes the old path and indexes the new path immediately.
        let start_move = std::time::Instant::now();
        verschieben_von(&state, dv, note_id, "archiv/idx03.md").unwrap();
        loop {
            let hits = state
                .such_index
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .search_fast("Wellenpaket_IDX03", 10)
                .unwrap();
            if hits.len() == 1 && hits[0].pfad == "archiv/idx03.md" {
                break;
            }
            assert!(
                start_move.elapsed() < budget,
                "Verschobene Notiz nicht innerhalb {budget:?} im such_index aktualisiert: {hits:?}"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        // Importing a dropped `.md` file into the vault indexes it immediately.
        let draussen = tempfile::tempdir().unwrap();
        let import_src = draussen.path().join("import_idx03.md");
        std::fs::write(&import_src, "# Import\nHamiltonian_IDX03\n").unwrap();
        let abwurf = crate::AbwurfPfade::default();
        abwurf.merken(std::slice::from_ref(&import_src));
        let start_imp = std::time::Instant::now();
        hineinlegen_erlaubt(&state, &abwurf, dv, &import_src, "notizen").unwrap();
        loop {
            let hits = state
                .such_index
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .search_fast("Hamiltonian_IDX03", 10)
                .unwrap();
            if hits.iter().any(|h| h.pfad == "notizen/import_idx03.md") {
                break;
            }
            assert!(
                start_imp.elapsed() < budget,
                "Importierte Notiz nicht innerhalb {budget:?} im such_index"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        // Saving a note in an external Datei-Vault outside the Gedächtnis-Vault stays harmless.
        let extern_dir = tempfile::tempdir().unwrap();
        let ext_dv = with_vault(&state, |vault| {
            dateien::einrichten(vault, extern_dir.path())
        })
        .unwrap()
        .id;
        let ext_id = notiz_anlegen_von(&state, ext_dv, "extern.md").unwrap();
        text_schreiben_von(&state, ext_dv, ext_id, "", "# Extern\nDraussenNur\n").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert!(state
            .such_index
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .search_fast("DraussenNur", 10)
            .unwrap()
            .is_empty());
    }
}

/// NO6: where a folder stands (Cortex, inside one, can become one), for its right-click menu.
#[tauri::command]
pub async fn cortex_lage(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
) -> Result<lern_core::cortex::Lage, String> {
    with_vault(&state, |v| lern_core::cortex::lage(v, vault, &ordner))
}

/// NO6: the look-through by rules: kinds, proposals, past exams; stored answers if set up before.
#[tauri::command]
pub async fn cortex_durchsehen(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
) -> Result<lern_core::cortex::Durchsicht, String> {
    with_vault(&state, |v| lern_core::cortex::durchsehen(v, vault, &ordner))
}

/// NO6: stores the answers and makes the folder a Cortex.
#[tauri::command]
pub async fn cortex_einrichten(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
    angaben: lern_core::cortex::Angaben,
) -> Result<lern_core::cortex::Cortex, String> {
    let res = with_vault(&state, |v| {
        lern_core::cortex::einrichten(v, vault, &ordner, angaben)
    })?;
    if let Ok(v) = aktueller_vault(&state) {
        crate::index_pfad_aktualisieren(
            &state,
            v,
            std::path::PathBuf::from(lern_core::cortex::ORDNER),
        );
    }
    Ok(res)
}

/// Sets or clears `hauptskriptum` on an active Cortex without requiring a matching `Fach` (FB3468).
pub fn cortex_hauptskriptum_setzen_von(
    v: &Vault,
    vault: Id,
    ordner: &str,
    datei: Option<Id>,
) -> lern_core::Result<lern_core::quellenrang::QuellenRang> {
    if ordner.is_empty()
        || ordner.contains('/')
        || ordner.contains('\\')
        || ordner == "."
        || ordner == ".."
        || !dateien::schalter(v, vault, ordner)?.cortex
    {
        return Err(lern_core::Error::Rejected(format!(
            "Kein aktiver Cortex für `{ordner}`."
        )));
    }
    let pfad = match datei {
        Some(id) => {
            let liste = dateien::dateien(v, vault)?;
            let gefunden = liste
                .into_iter()
                .find(|d| d.kennung == id)
                .ok_or_else(|| lern_core::Error::Rejected("Diese Datei gibt es nicht.".into()))?;
            if !gefunden
                .pfad
                .strip_prefix(ordner)
                .is_some_and(|rest| rest.starts_with('/'))
            {
                return Err(lern_core::Error::Rejected(
                    "Das Hauptskriptum muss innerhalb dieses Cortex-Ordners liegen.".into(),
                ));
            }
            let klein = gefunden.pfad.to_lowercase();
            if !gefunden.da || !klein.ends_with(".pdf") || klein.ends_with(".original.pdf") {
                return Err(lern_core::Error::Rejected(
                    "Als Hauptskriptum sind nur vorhandene PDF-Dateien möglich.".into(),
                ));
            }
            Some(gefunden.pfad)
        }
        None => None,
    };
    let mut angaben = lern_core::cortex::lesen(v, vault, ordner)?
        .map(|c| c.angaben)
        .unwrap_or_default();
    angaben.hauptskriptum = datei;
    if let Some(id) = datei {
        angaben.zweitskript.retain(|x| *x != id);
    }
    lern_core::cortex::einrichten(v, vault, ordner, angaben)?;
    Ok(lern_core::quellenrang::QuellenRang {
        fach: String::new(),
        hauptskriptum: pfad.clone(),
        hat_leseplan: false,
        quellen: pfad.into_iter().collect(),
    })
}

/// Sets or clears `hauptskriptum` on an active Cortex without a matching `Fach` (FB3468).
#[tauri::command]
pub async fn cortex_hauptskriptum_setzen(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
    datei: Option<Id>,
) -> Result<lern_core::quellenrang::QuellenRang, String> {
    let res = with_vault_blocking(&state, move |v| {
        cortex_hauptskriptum_setzen_von(v, vault, &ordner, datei).map_err(core_err)
    })
    .await?;
    if let Ok(v) = aktueller_vault(&state) {
        crate::index_pfad_aktualisieren(
            &state,
            v,
            std::path::PathBuf::from(lern_core::cortex::ORDNER),
        );
    }
    Ok(res)
}

/// NO6: takes the Cortex away; files, answers and learning state stay.
#[tauri::command]
pub async fn cortex_entfernen(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
) -> Result<(), String> {
    with_vault(&state, |v| lern_core::cortex::entfernen(v, vault, &ordner))
}

/// WF6: scans the Cortex folder on disk for newly added files and merges them without
/// overwriting manual roles, `aufgespart` locks, notation, or exam settings.
#[tauri::command]
pub async fn cortex_auffrischen(
    state: State<'_, AppState>,
    vault: Id,
    ordner: String,
) -> Result<lern_core::cortex::AuffrischenErgebnis, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(sprache, cortex_auffrischen_von(&state, vault, ordner).await)
}

async fn cortex_auffrischen_von(
    state: &AppState,
    vault: Id,
    ordner: String,
) -> Result<lern_core::cortex::AuffrischenErgebnis, String> {
    let v = aktueller_vault(state)?;
    let v_idx = v.clone();
    // Disk scan (`einlesen_im_ordner`) runs off the async worker threads.
    let res = crate::tutor::blockierend(move || {
        lern_core::cortex::cortex_auffrischen(&v, vault, &ordner).map_err(crate::core_err)
    })
    .await?;
    crate::index_pfad_aktualisieren(
        state,
        v_idx,
        std::path::PathBuf::from(lern_core::cortex::ORDNER),
    );
    Ok(res)
}

/// CX1: lists persistent learning rules for a Cortex.
#[tauri::command]
pub async fn cortex_lernregeln(
    state: State<'_, AppState>,
    cortex: String,
) -> Result<Vec<lern_core::lehrhinweise::Lernregel>, String> {
    with_vault(&state, |v| {
        lern_core::lehrhinweise::regeln_laden(v, &cortex)
    })
}

/// CX1: stores a persistent learning rule for a Cortex.
#[tauri::command]
pub async fn cortex_lernregel_speichern(
    state: State<'_, AppState>,
    cortex: String,
    text: String,
    quelle: Option<String>,
) -> Result<lern_core::lehrhinweise::Lernregel, String> {
    let jetzt = chrono::Local::now().fixed_offset();
    with_vault(&state, |v| {
        lern_core::lehrhinweise::regel_speichern(v, &cortex, &text, quelle.as_deref(), jetzt)
    })
}

/// CX1: removes a persistent learning rule by its ID.
#[tauri::command]
pub async fn cortex_lernregel_entfernen(
    state: State<'_, AppState>,
    id: Id,
) -> Result<lern_core::lehrhinweise::Lernregel, String> {
    let jetzt = chrono::Local::now().fixed_offset();
    with_vault(&state, |v| {
        lern_core::lehrhinweise::regel_entfernen(v, id, jetzt)
    })
}

/// CX3: returns the 2-layer tutor brain overview (app-core main brain vs. vault user memory).
#[tauri::command]
pub async fn tutor_brain_uebersicht(
    state: State<'_, AppState>,
    cortex: Option<String>,
) -> Result<lern_core::gefuehrt::TutorBrainUebersicht, String> {
    let vault = crate::aktueller_vault(&state)?;
    lern_core::gefuehrt::tutor_brain_uebersicht(&vault, cortex.as_deref())
        .map_err(|e| e.to_string())
}

/// CX3: takes back a single personal experience rule by its ID (append-only).
#[tauri::command]
pub async fn tutor_brain_erfahrung_zurueck(
    state: State<'_, AppState>,
    id: String,
) -> Result<lern_core::gefuehrt::erfahrungen::Erfahrung, String> {
    let vault = crate::aktueller_vault(&state)?;
    let jetzt = chrono::Local::now().fixed_offset();
    lern_core::gefuehrt::erfahrungen::zuruecknehmen(&vault, &id, jetzt).map_err(|e| e.to_string())
}

/// CX3: takes back all active experience rules in one scope (`None` = global, `Some(c)` = Cortex).
#[tauri::command]
pub async fn tutor_brain_bereich_leeren(
    state: State<'_, AppState>,
    cortex: Option<String>,
) -> Result<Vec<lern_core::gefuehrt::erfahrungen::Erfahrung>, String> {
    let vault = crate::aktueller_vault(&state)?;
    let jetzt = chrono::Local::now().fixed_offset();
    lern_core::gefuehrt::erfahrungen::bereich_leeren(&vault, cortex.as_deref(), jetzt)
        .map_err(|e| e.to_string())
}
