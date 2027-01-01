//! Thin Tauri commands for the deterministic physics plot core (Karte 3566).
//! All validation, execution, and provenance checks live in `lern_core::latex::plots`.

use std::path::{Path, PathBuf};
use std::time::Duration;

use lern_core::latex::{
    self, DatenVorschau, PlotAusfuehrungErgebnis, PlotProvenance, PlotSpec, PythonRuntimeStatus,
    PLOT_STANDARD_TIMEOUT,
};
use lern_core::Vault;
use tauri::State;

use crate::sicherung::daten_ordner;
use crate::tutor::blockierend;
use crate::{aktueller_vault, AppState};

const MIN_PLOT_TIMEOUT_S: u64 = 5;
const MAX_PLOT_TIMEOUT_S: u64 = 300;

fn plot_timeout(timeout_s: Option<u64>) -> Duration {
    Duration::from_secs(
        timeout_s
            .unwrap_or_else(|| PLOT_STANDARD_TIMEOUT.as_secs())
            .clamp(MIN_PLOT_TIMEOUT_S, MAX_PLOT_TIMEOUT_S),
    )
}

fn plot_ausfuehren_in(
    vault: &Vault,
    projekt_pfad: &Path,
    spec_rel_pfad: &str,
    app_daten: Option<&Path>,
    timeout_s: Option<u64>,
) -> Result<PlotAusfuehrungErgebnis, String> {
    let projekt_root =
        latex::pfad_sicher_im_vault(vault, projekt_pfad, true).map_err(|e| e.to_string())?;
    let python_bin: Option<PathBuf> = app_daten
        .map(latex::python_runtime_pfad)
        .filter(|p| p.is_file());
    latex::plot_ausfuehren(
        &projekt_root,
        spec_rel_pfad,
        python_bin.as_deref(),
        plot_timeout(timeout_s),
    )
    .map_err(|e| e.to_string())
}

fn provenance_lesen_in(
    vault: &Vault,
    projekt_pfad: &Path,
    plot_name: &str,
) -> Result<PlotProvenance, String> {
    let projekt_root =
        latex::pfad_sicher_im_vault(vault, projekt_pfad, true).map_err(|e| e.to_string())?;
    latex::provenance_lesen(&projekt_root, plot_name).map_err(|e| e.to_string())
}

/// Reports availability and scientific package status of the isolated Python runtime under `app_daten/python/`.
#[tauri::command]
pub async fn latex_plot_status(app: tauri::AppHandle) -> Result<PythonRuntimeStatus, String> {
    let app_daten = daten_ordner(&app).ok();
    blockierend(move || Ok(latex::python_runtime_status(app_daten.as_deref()))).await
}

/// Executes a declarative `.plot.json` spec inside a vault-safe LaTeX project and verifies its provenance.
#[tauri::command]
pub async fn latex_plot_ausfuehren(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    projekt_pfad: String,
    spec_rel_pfad: String,
    timeout_s: Option<u64>,
) -> Result<PlotAusfuehrungErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let app_daten = daten_ordner(&app).ok();
    blockierend(move || {
        plot_ausfuehren_in(
            &vault,
            Path::new(&projekt_pfad),
            &spec_rel_pfad,
            app_daten.as_deref(),
            timeout_s,
        )
    })
    .await
}

/// Reads `plots/<plot_name>.provenance.json` safely inside a vault-contained LaTeX project.
#[tauri::command]
pub async fn latex_plot_provenance_lesen(
    state: State<'_, AppState>,
    projekt_pfad: String,
    plot_name: String,
) -> Result<PlotProvenance, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || provenance_lesen_in(&vault, Path::new(&projekt_pfad), &plot_name)).await
}

fn daten_vorschau_in(
    vault: &Vault,
    projekt_pfad: &Path,
    rel_pfad: &str,
    blatt: Option<&str>,
) -> Result<DatenVorschau, String> {
    let projekt_root =
        latex::pfad_sicher_im_vault(vault, projekt_pfad, true).map_err(|e| e.to_string())?;
    latex::daten_vorschau(&projekt_root, rel_pfad, blatt).map_err(|e| e.to_string())
}

/// Returns an 8-row tolerant lab preview (auto-detected delimiter/decimal/encoding/units/stats)
/// for a raw CSV/TSV/TXT/XLSX file strictly inside `<projekt_pfad>/daten/`.
#[tauri::command]
pub async fn latex_daten_vorschau(
    state: State<'_, AppState>,
    projekt_pfad: String,
    rel_pfad: String,
    blatt: Option<String>,
) -> Result<DatenVorschau, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        daten_vorschau_in(
            &vault,
            Path::new(&projekt_pfad),
            &rel_pfad,
            blatt.as_deref(),
        )
    })
    .await
}

fn plot_spec_speichern_in(
    vault: &Vault,
    projekt_pfad: &Path,
    spec_rel_pfad: &str,
    spec: &PlotSpec,
) -> Result<(), String> {
    let projekt_root =
        latex::pfad_sicher_im_vault(vault, projekt_pfad, true).map_err(|e| e.to_string())?;
    latex::plot_spec_speichern(&projekt_root, spec_rel_pfad, spec).map_err(|e| e.to_string())?;
    Ok(())
}

/// Validates and atomically writes `plots/<name>.plot.json` strictly inside a vault-contained LaTeX project.
#[tauri::command]
pub async fn latex_plot_spec_speichern(
    state: State<'_, AppState>,
    projekt_pfad: String,
    spec_rel_pfad: String,
    spec: PlotSpec,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        plot_spec_speichern_in(&vault, Path::new(&projekt_pfad), &spec_rel_pfad, &spec)
    })
    .await
}

fn plot_datei_lesen_in(
    vault: &Vault,
    projekt_pfad: &Path,
    rel_pfad: &str,
) -> Result<String, String> {
    let projekt_root =
        latex::pfad_sicher_im_vault(vault, projekt_pfad, true).map_err(|e| e.to_string())?;
    latex::plot_datei_lesen(&projekt_root, rel_pfad).map_err(|e| e.to_string())
}

/// Reads a whitelisted plot file (`daten/*.{csv,tsv,txt,dat}`, `plots/*.plot.json`, or
/// `generiert/werte.tex`) strictly inside a vault-contained LaTeX project.
#[tauri::command]
pub async fn latex_plot_datei_lesen(
    state: State<'_, AppState>,
    projekt_pfad: String,
    rel_pfad: String,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || plot_datei_lesen_in(&vault, Path::new(&projekt_pfad), &rel_pfad)).await
}
