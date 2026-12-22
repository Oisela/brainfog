//! Tauri commands for the LaTeX workspace backend (0.9, L2).
//! All compiler, SyncTeX, and vault path-safety rules live in `lern_core::latex`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use lern_core::latex::{
    self, Abschnitt, CompilerArt, CompilerStatus, KompilierErgebnis, KompilierOptionen,
    LatexProjekt, PdfExportErgebnis, PdfStelle, QuellStelle, VorlageArt,
};
use lern_core::Vault;
use serde::Serialize;
use tauri::State;

use crate::schreiben::{self, Marken, SchreibState};
use crate::sicherung::daten_ordner;
use crate::tutor::blockierend;
use crate::{aktueller_vault, AppState};

const STANDARD_TIMEOUT_S: u64 = 20;
const MIN_TIMEOUT_S: u64 = 5;
const MAX_TIMEOUT_S: u64 = 300;

/// Metadata of a built-in LaTeX starter template (without full source text).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VorlageInfo {
    pub art: VorlageArt,
    pub name: &'static str,
    pub beschreibung: &'static str,
    pub hauptdatei: &'static str,
}

struct ProjektBuildSchloss {
    sperre: Arc<Mutex<()>>,
    abbruch: Option<Arc<AtomicBool>>,
}

/// Per-project build serialization and cooperative cancellation for superseded runs.
static LAUFENDE_BUILDS: LazyLock<Mutex<HashMap<String, ProjektBuildSchloss>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn build_registrieren(projekt_id: &str) -> (Arc<Mutex<()>>, Arc<AtomicBool>) {
    let mut map = LAUFENDE_BUILDS.lock().unwrap_or_else(|e| e.into_inner());
    let eintrag = map
        .entry(projekt_id.to_string())
        .or_insert_with(|| ProjektBuildSchloss {
            sperre: Arc::new(Mutex::new(())),
            abbruch: None,
        });
    if let Some(alt) = eintrag.abbruch.take() {
        alt.store(true, Ordering::Relaxed);
    }
    let neu = Arc::new(AtomicBool::new(false));
    eintrag.abbruch = Some(Arc::clone(&neu));
    (Arc::clone(&eintrag.sperre), neu)
}

fn build_beenden(projekt_id: &str, flag: &Arc<AtomicBool>) {
    let mut map = LAUFENDE_BUILDS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(eintrag) = map.get_mut(projekt_id) {
        if eintrag
            .abbruch
            .as_ref()
            .is_some_and(|aktiv| Arc::ptr_eq(aktiv, flag))
        {
            eintrag.abbruch = None;
        }
    }
}

fn kompilier_timeout(timeout_s: Option<u64>) -> Duration {
    Duration::from_secs(
        timeout_s
            .unwrap_or(STANDARD_TIMEOUT_S)
            .clamp(MIN_TIMEOUT_S, MAX_TIMEOUT_S),
    )
}

fn gliederung_von(quelle: &str) -> Vec<Abschnitt> {
    latex::gliederung(quelle)
}

fn vorlagen_liste() -> Vec<VorlageInfo> {
    latex::alle_vorlagen()
        .iter()
        .map(|art| {
            let v = latex::vorlage_erzeugen(*art, "");
            VorlageInfo {
                art: v.art,
                name: v.name,
                beschreibung: v.beschreibung,
                hauptdatei: v.hauptdatei,
            }
        })
        .collect()
}

fn projekt_anlegen_in(
    vault: &Vault,
    ziel_ordner: &Path,
    titel: &str,
    vorlage: VorlageArt,
) -> Result<LatexProjekt, String> {
    latex::projekt_anlegen(vault, ziel_ordner, titel, vorlage).map_err(|e| e.to_string())
}

fn projekt_laden_in(vault: &Vault, pfad: &Path) -> Result<LatexProjekt, String> {
    latex::projekt_laden(vault, pfad).map_err(|e| e.to_string())
}

fn kompilieren_in(
    vault: &Vault,
    pfad: &Path,
    hauptdatei: Option<&str>,
    compiler: Option<CompilerArt>,
    app_daten: Option<PathBuf>,
    timeout_s: Option<u64>,
) -> Result<KompilierErgebnis, String> {
    let (projekt_ordner, haupt, _) =
        latex::projekt_aufloesen(vault, pfad, hauptdatei).map_err(|e| e.to_string())?;
    let id = latex::projekt_id(&projekt_ordner);
    let (sperre, abbruch) = build_registrieren(&id);
    let _guard = sperre.lock().unwrap_or_else(|e| e.into_inner());
    let optionen = KompilierOptionen {
        compiler,
        app_daten,
        timeout: kompilier_timeout(timeout_s),
        abbruch: Some(Arc::clone(&abbruch)),
    };
    let ergebnis =
        latex::kompilieren(vault, &projekt_ordner, &haupt, &optionen).map_err(|e| e.to_string());
    build_beenden(&id, &abbruch);
    ergebnis
}

fn pdf_exportieren_in(
    vault: &Vault,
    pfad: &Path,
    hauptdatei: Option<&str>,
    ziel_pfad: &Path,
) -> Result<PdfExportErgebnis, String> {
    latex::pdf_exportieren(vault, pfad, hauptdatei, ziel_pfad).map_err(|e| e.to_string())
}

/// The preview PDF of the last build, read from the isolated build folder (L3 shows it).
fn pdf_lesen_in(vault: &Vault, pfad: &Path, hauptdatei: Option<&str>) -> Result<Vec<u8>, String> {
    let pdf = latex::vorschau_pdf(vault, pfad, hauptdatei).map_err(|e| e.to_string())?;
    std::fs::read(&pdf).map_err(|e| e.to_string())
}

fn synctex_vorwaerts_in(
    vault: &Vault,
    pfad: &Path,
    hauptdatei: Option<&str>,
    datei: &str,
    zeile: u32,
) -> Result<Option<PdfStelle>, String> {
    let (projekt_ordner, haupt, _) =
        latex::projekt_aufloesen(vault, pfad, hauptdatei).map_err(|e| e.to_string())?;
    let id = latex::projekt_id(&projekt_ordner);
    let build = latex::build_ordner(vault, &id).map_err(|e| e.to_string())?;
    latex::synctex_vorwaerts(&build, &projekt_ordner, &haupt, datei, zeile)
        .map_err(|e| e.to_string())
}

fn synctex_rueckwaerts_in(
    vault: &Vault,
    pfad: &Path,
    hauptdatei: Option<&str>,
    seite: u32,
    x: f64,
    y: f64,
) -> Result<Option<QuellStelle>, String> {
    let (projekt_ordner, haupt, _) =
        latex::projekt_aufloesen(vault, pfad, hauptdatei).map_err(|e| e.to_string())?;
    let id = latex::projekt_id(&projekt_ordner);
    let build = latex::build_ordner(vault, &id).map_err(|e| e.to_string())?;
    latex::synctex_rueckwaerts(&build, &projekt_ordner, &haupt, seite, x, y)
        .map_err(|e| e.to_string())
}

/// Reports installed LaTeX compilers (`tectonic` preferred, plus `latexmk`/`pdflatex`),
/// their version and binary path, and whether the `synctex` CLI is available.
#[tauri::command]
pub async fn latex_compiler_status(app: tauri::AppHandle) -> Result<CompilerStatus, String> {
    let app_daten = daten_ordner(&app).ok();
    blockierend(move || Ok(latex::compiler_status(app_daten.as_deref()))).await
}

/// Checks installed LaTeX compilers (`latex_compiler_status` alias for WF5 callers).
#[tauri::command]
pub async fn latex_compiler_pruefen(app: tauri::AppHandle) -> Result<CompilerStatus, String> {
    latex_compiler_status(app).await
}

/// Extracts the heading outline (`\section`, `\subsection`, …) of a LaTeX source string.
#[tauri::command]
pub fn latex_gliederung(quelle: String) -> Vec<Abschnitt> {
    gliederung_von(&quelle)
}

/// Lists all built-in LaTeX starter templates.
#[tauri::command]
pub fn latex_vorlagen() -> Vec<VorlageInfo> {
    vorlagen_liste()
}

/// Checks only the prose of a `.tex` source via `latex_bereinigen` and maps marks back to source spans.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn schreiben_marken_latex(
    app: tauri::AppHandle,
    state: State<'_, SchreibState>,
    app_state: State<'_, AppState>,
    text: String,
    cursor: Option<u32>,
    idle: bool,
    ss: bool,
    saetze: bool,
) -> Result<Marken, String> {
    schreiben::schreiben_marken(
        app,
        state,
        app_state,
        text,
        cursor,
        idle,
        ss,
        saetze,
        Some(true),
    )
    .await
}

/// Creates a new LaTeX project folder from a built-in starter template inside the vault.
#[tauri::command]
pub async fn latex_projekt_anlegen(
    state: State<'_, AppState>,
    ziel_ordner: String,
    titel: String,
    vorlage: VorlageArt,
) -> Result<LatexProjekt, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || projekt_anlegen_in(&vault, Path::new(&ziel_ordner), &titel, vorlage)).await
}

/// Loads an existing LaTeX project (from a folder or a `.tex` file inside the vault).
#[tauri::command]
pub async fn latex_projekt_laden(
    state: State<'_, AppState>,
    pfad: String,
) -> Result<LatexProjekt, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || projekt_laden_in(&vault, Path::new(&pfad))).await
}

/// Compiles a LaTeX project into the isolated `<vault>/.lern/tex-build/<projekt-id>/` folder.
#[tauri::command]
pub async fn latex_kompilieren(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    pfad: String,
    hauptdatei: Option<String>,
    compiler: Option<CompilerArt>,
    timeout_s: Option<u64>,
) -> Result<KompilierErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let app_daten = daten_ordner(&app).ok();
    blockierend(move || {
        kompilieren_in(
            &vault,
            Path::new(&pfad),
            hauptdatei.as_deref(),
            compiler,
            app_daten,
            timeout_s,
        )
    })
    .await
}

/// Exports the compiled preview PDF atomically to a `.pdf` path inside the vault.
#[tauri::command]
pub async fn latex_pdf_exportieren(
    state: State<'_, AppState>,
    pfad: String,
    hauptdatei: Option<String>,
    ziel_pfad: String,
) -> Result<PdfExportErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pdf_exportieren_in(
            &vault,
            Path::new(&pfad),
            hauptdatei.as_deref(),
            Path::new(&ziel_pfad),
        )
    })
    .await
}

/// Alias for `latex_pdf_exportieren` used by WF5 callers.
#[tauri::command]
pub async fn latex_exportieren(
    state: State<'_, AppState>,
    pfad: String,
    hauptdatei: Option<String>,
    ziel_pfad: String,
) -> Result<PdfExportErgebnis, String> {
    latex_pdf_exportieren(state, pfad, hauptdatei, ziel_pfad).await
}

/// The bytes of the compiled preview PDF, without a JSON detour (like `dateien_lesen`).
#[tauri::command]
pub async fn latex_pdf_lesen(
    state: State<'_, AppState>,
    pfad: String,
    hauptdatei: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || pdf_lesen_in(&vault, Path::new(&pfad), hauptdatei.as_deref()))
        .await
        .map(tauri::ipc::Response::new)
}

/// SyncTeX forward jump: `(file, 1-based line) -> PDF box`.
#[tauri::command]
pub async fn latex_synctex_vorwaerts(
    state: State<'_, AppState>,
    pfad: String,
    hauptdatei: Option<String>,
    datei: String,
    zeile: u32,
) -> Result<Option<PdfStelle>, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        synctex_vorwaerts_in(
            &vault,
            Path::new(&pfad),
            hauptdatei.as_deref(),
            &datei,
            zeile,
        )
    })
    .await
}

/// SyncTeX inverse jump: `(1-based page, x_pt, y_pt) -> (project-relative file, 1-based line)`.
#[tauri::command]
pub async fn latex_synctex_rueckwaerts(
    state: State<'_, AppState>,
    pfad: String,
    hauptdatei: Option<String>,
    seite: u32,
    x: f64,
    y: f64,
) -> Result<Option<QuellStelle>, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        synctex_rueckwaerts_in(&vault, Path::new(&pfad), hauptdatei.as_deref(), seite, x, y)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tauri_helpers_create_load_export_and_resolve_synctex_safely() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        let p = projekt_anlegen_in(
            &vault,
            Path::new("notizen/demo-tex"),
            "Demo Protokoll",
            VorlageArt::Laborprotokoll,
        )
        .unwrap();
        assert_eq!(p.hauptdatei, "main.tex");

        let geladen = projekt_laden_in(&vault, &p.projekt_ordner).unwrap();
        assert_eq!(geladen.projekt_id, p.projekt_id);

        // Path escape is rejected.
        assert!(projekt_laden_in(&vault, Path::new("../aussen")).is_err());

        // SyncTeX roundtrip against isolated build folder works without `synctex` CLI.
        std::fs::create_dir_all(&p.build_ordner).unwrap();
        std::fs::write(
            p.build_ordner.join("main.synctex"),
            "SyncTeX Version:1\nInput:1:./main.tex\nOutput:main.pdf\nMagnification:1000\nUnit:1\nX Offset:0\nY Offset:0\nContent:\n{1\n(1,7:4718592,7864320:13107200,786432,131072\n)\n}1\nPostamble:\n",
        )
        .unwrap();
        let vor = synctex_vorwaerts_in(&vault, &p.projekt_ordner, None, "main.tex", 7)
            .unwrap()
            .unwrap();
        assert_eq!(vor.seite, 1);
        let rueck = synctex_rueckwaerts_in(&vault, &p.projekt_ordner, None, 1, 100.0, 114.0)
            .unwrap()
            .unwrap();
        assert_eq!(rueck.datei, "main.tex");
        assert_eq!(rueck.zeile, 7);

        // PDF export writes atomically inside vault and blocks outside paths.
        assert!(pdf_lesen_in(&vault, &p.projekt_ordner, None).is_err());
        // A half-written PDF (no `%%EOF` yet) is not shown either.
        std::fs::write(p.build_ordner.join("main.pdf"), b"%PDF-1.4\nhalb").unwrap();
        assert!(pdf_lesen_in(&vault, &p.projekt_ordner, None).is_err());
        std::fs::write(p.build_ordner.join("main.pdf"), b"%PDF-1.4\n%%EOF\n").unwrap();
        assert_eq!(
            pdf_lesen_in(&vault, &p.projekt_ordner, None).unwrap(),
            b"%PDF-1.4\n%%EOF\n"
        );
        let exp = pdf_exportieren_in(
            &vault,
            &p.projekt_ordner,
            None,
            Path::new("notizen/demo-tex/export.pdf"),
        )
        .unwrap();
        assert!(exp.pfad.is_file());
        assert!(
            pdf_exportieren_in(&vault, &p.projekt_ordner, None, Path::new("../escape.pdf"))
                .is_err()
        );
    }

    #[test]
    fn newer_build_registration_cancels_previous_build_flag() {
        let (_, flag1) = build_registrieren("test-cancel-proj");
        assert!(!flag1.load(Ordering::Relaxed));
        let (_, flag2) = build_registrieren("test-cancel-proj");
        assert!(flag1.load(Ordering::Relaxed));
        assert!(!flag2.load(Ordering::Relaxed));
        build_beenden("test-cancel-proj", &flag2);
    }

    #[test]
    fn timeout_clamps_to_safe_bounds() {
        assert_eq!(
            kompilier_timeout(None),
            Duration::from_secs(STANDARD_TIMEOUT_S)
        );
        assert_eq!(kompilier_timeout(None), Duration::from_secs(20));
        assert_eq!(
            kompilier_timeout(Some(1)),
            Duration::from_secs(MIN_TIMEOUT_S)
        );
        assert_eq!(
            kompilier_timeout(Some(9_999)),
            Duration::from_secs(MAX_TIMEOUT_S)
        );
    }

    #[test]
    fn compiler_args_enforce_no_shell_escape_and_synctex() {
        let outdir = Path::new("/tmp/build");
        for art in [CompilerArt::Latexmk, CompilerArt::Pdflatex] {
            let args = latex::compiler_argumente(art, outdir, "main.tex");
            assert!(args.iter().any(|a| a == "-interaction=nonstopmode"));
            assert!(args.iter().any(|a| a == "-file-line-error"));
            assert!(args.iter().any(|a| a == "-synctex=1"));
            assert!(args.iter().any(|a| a == "-no-shell-escape"));
            assert!(
                !args
                    .iter()
                    .any(|a| a == "-shell-escape" || a == "--shell-escape"),
                "{art:?} must never enable shell-escape: {args:?}"
            );
        }
        let tectonic = latex::compiler_argumente(CompilerArt::Tectonic, outdir, "main.tex");
        assert!(tectonic.iter().any(|a| a == "--synctex"));
        assert!(!tectonic.iter().any(|a| a.contains("shell-escape")));
    }

    #[test]
    fn rejects_path_traversal_and_symlink_escape() {
        let tmp = tempfile::tempdir().unwrap();
        let aussen = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        std::fs::write(aussen.path().join("secret.tex"), "\\documentclass{article}").unwrap();

        assert!(projekt_laden_in(&vault, Path::new("../aussen")).is_err());
        assert!(kompilieren_in(&vault, Path::new("../aussen"), None, None, None, None).is_err());
        assert!(synctex_vorwaerts_in(&vault, Path::new("../aussen"), None, "main.tex", 1).is_err());
        assert!(
            synctex_rueckwaerts_in(&vault, Path::new("../aussen"), None, 1, 10.0, 10.0).is_err()
        );
        assert!(
            pdf_exportieren_in(&vault, Path::new("../aussen"), None, Path::new("out.pdf")).is_err()
        );

        #[cfg(unix)]
        {
            let link = vault.root().join("escape-link");
            std::os::unix::fs::symlink(aussen.path(), &link).unwrap();
            assert!(projekt_laden_in(&vault, &link).is_err());
            assert!(kompilieren_in(&vault, &link, None, None, None, None).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn preserves_last_green_pdf_atomically_on_compile_error() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let p = projekt_anlegen_in(
            &vault,
            Path::new("tex/atom"),
            "Atomisch",
            VorlageArt::Minimal,
        )
        .unwrap();

        let fake_app = tempfile::tempdir().unwrap();
        let bin_dir = fake_app.path().join("tectonic");
        std::fs::create_dir_all(&bin_dir).unwrap();
        let script = bin_dir.join("tectonic");
        std::fs::write(
            &script,
            "#!/bin/sh\noutdir=\"$2\"\nif grep -q FAIL_NOW main.tex; then\n  printf '%s' '%PDF-1.4\\nbroken' > \"$outdir/main.pdf\"\n  exit 1\nfi\nprintf '%s\\n' '%PDF-1.4' 'green' '%%EOF' > \"$outdir/main.pdf\"\nexit 0\n",
        )
        .unwrap();
        let mut perms = std::fs::metadata(&script).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script, perms).unwrap();

        let ok = kompilieren_in(
            &vault,
            &p.projekt_ordner,
            None,
            Some(CompilerArt::Tectonic),
            Some(fake_app.path().to_path_buf()),
            Some(20),
        )
        .unwrap();
        assert!(ok.ok);
        assert!(!ok.pdf_veraltet);
        let gruen = pdf_lesen_in(&vault, &p.projekt_ordner, None).unwrap();
        assert_eq!(gruen, b"%PDF-1.4\ngreen\n%%EOF\n");

        let main_tex = p.projekt_ordner.join("main.tex");
        std::fs::write(&main_tex, "FAIL_NOW\n").unwrap();
        let fehl = kompilieren_in(
            &vault,
            &p.projekt_ordner,
            None,
            Some(CompilerArt::Tectonic),
            Some(fake_app.path().to_path_buf()),
            Some(20),
        )
        .unwrap();
        assert!(!fehl.ok);
        assert!(fehl.pdf_veraltet);
        let noch_gruen = pdf_lesen_in(&vault, &p.projekt_ordner, None).unwrap();
        assert_eq!(noch_gruen, gruen);
    }

    #[test]
    fn gliederung_and_vorlagen_helpers_return_core_data() {
        let abschnitte = gliederung_von("\\section{Intro}\nText\n\\subsection{Details}\n");
        assert_eq!(abschnitte.len(), 2);
        assert_eq!(abschnitte[0].titel, "Intro");
        assert_eq!(abschnitte[1].titel, "Details");

        let vorlagen = vorlagen_liste();
        assert_eq!(vorlagen.len(), 4);
        assert!(vorlagen.iter().all(|v| v.hauptdatei == "main.tex"));
    }
}
