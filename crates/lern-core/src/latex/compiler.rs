//! External LaTeX compiler runner (Tectonic primary, `latexmk`/`pdflatex` fallback),
//! isolated `.lern/tex-build/<projekt-id>/` build directories, timeout/cancellation handling,
//! and SyncTeX forward/inverse lookup with pure-Rust primary + optional `synctex` CLI fallback.

use std::ffi::OsStr;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::latex::gliederung::{log_parsen, LogMeldung, LogSchwere};
use crate::latex::normiere_relativ_pfad;
use crate::latex::synctex::{PdfStelle, QuellStelle, SyncTex};
use crate::sync::ohne_konsole;
use crate::Vault;

/// Structured German hint returned when no supported LaTeX compiler binary is found.
pub const KEIN_COMPILER_MELDUNG: &str = "Kein LaTeX-Compiler gefunden. Bitte installiere Tectonic oder ein TeX-System (latexmk/pdflatex).";

/// Default compilation timeout.
pub const STANDARD_TIMEOUT: Duration = Duration::from_secs(60);
/// Short timeout for `--version` and `synctex` CLI probes.
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// Cap captured compiler output and `.log` reads so runaway TeX loops cannot exhaust RAM.
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const POLL_INTERVALL: Duration = Duration::from_millis(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompilerArt {
    Tectonic,
    Latexmk,
    Pdflatex,
}

impl CompilerArt {
    pub fn name(self) -> &'static str {
        match self {
            Self::Tectonic => "tectonic",
            Self::Latexmk => "latexmk",
            Self::Pdflatex => "pdflatex",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompilerInfo {
    pub art: CompilerArt,
    pub pfad: PathBuf,
    pub version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompilerStatus {
    /// Preferred available compiler (`tectonic` > `latexmk` > `pdflatex`), or `None`.
    pub aktiv: Option<CompilerInfo>,
    /// All detected compilers in preference order.
    pub verfuegbar: Vec<CompilerInfo>,
    /// Whether the external `synctex` CLI binary was found (pure-Rust SyncTeX always works).
    pub synctex_cli: bool,
    /// Clear German message when no compiler is installed.
    pub hinweis: Option<String>,
}

#[derive(Debug, Clone)]
pub struct KompilierOptionen {
    /// Explicit compiler choice; `None` auto-selects (`tectonic` > `latexmk` > `pdflatex`).
    pub compiler: Option<CompilerArt>,
    /// Optional app data directory where a locally installed `tectonic` binary may live.
    pub app_daten: Option<PathBuf>,
    /// Maximum runtime before the compiler subprocess is killed.
    pub timeout: Duration,
    /// Cooperative cancellation flag (e.g. superseded by a newer build).
    pub abbruch: Option<Arc<AtomicBool>>,
}

impl Default for KompilierOptionen {
    fn default() -> Self {
        Self {
            compiler: None,
            app_daten: None,
            timeout: STANDARD_TIMEOUT,
            abbruch: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KompilierStatus {
    Ok,
    Fehler,
    KeinCompiler,
    Zeitueberschreitung,
    Abgebrochen,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KompilierErgebnis {
    pub status: KompilierStatus,
    pub ok: bool,
    pub compiler: Option<CompilerArt>,
    pub dauer_ms: u64,
    pub projekt_id: String,
    pub build_ordner: PathBuf,
    /// Preview PDF inside `build_ordner` (or the preserved last valid PDF on a failed build).
    pub pdf_pfad: Option<PathBuf>,
    /// `true` when this run failed/timed out/was cancelled, but an older valid PDF is still shown.
    pub pdf_veraltet: bool,
    /// `.synctex.gz` or `.synctex` inside `build_ordner`, if present.
    pub synctex_pfad: Option<PathBuf>,
    pub meldungen: Vec<LogMeldung>,
    pub fehler_anzahl: usize,
    pub warnung_anzahl: usize,
    pub hinweis: Option<String>,
    pub roh_log: String,
}

/// Computes a deterministic, filesystem-safe project ID (`<slug>-<hash12>`) from a project path.
pub fn projekt_id(projekt_ordner: &Path) -> String {
    let basis = std::fs::canonicalize(projekt_ordner).unwrap_or_else(|_| projekt_ordner.into());
    let norm = normiere_system_pfad(&basis);
    let slug = slug_kurz(
        basis
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("projekt"),
    );
    let hash = Sha256::digest(norm.as_bytes());
    let hex: String = hash[..6].iter().map(|b| format!("{b:02x}")).collect();
    format!("{slug}-{hex}")
}

fn normiere_system_pfad(pfad: &Path) -> String {
    let s = pfad.to_string_lossy().replace('\\', "/");
    if let Some(unc) = s.strip_prefix("//?/UNC/") {
        format!("//{unc}")
    } else if let Some(rest) = s.strip_prefix("//?/") {
        rest.to_string()
    } else {
        s
    }
}

// Perl (`latexmk`) and kpathsea (`pdflatex`/MiKTeX/TeX Live) reject `\\?\` verbatim paths.
fn ohne_verbatim(pfad: &Path) -> PathBuf {
    let Some(s) = pfad.to_str() else {
        return pfad.to_path_buf();
    };
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{unc}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        pfad.to_path_buf()
    }
}

fn slug_kurz(name: &str) -> String {
    let mut out = String::new();
    let mut trenner = false;
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            if trenner && !out.is_empty() && out.len() < 32 {
                out.push('-');
            }
            trenner = false;
            if out.len() < 32 {
                out.push(c.to_ascii_lowercase());
            }
        } else {
            trenner = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "projekt".to_string()
    } else {
        out
    }
}

/// Returns the isolated build directory `<vault>/.lern/tex-build/<projekt-id>/`.
pub fn build_ordner(vault: &Vault, id: &str) -> Result<PathBuf> {
    if id.is_empty()
        || id.len() > 80
        || id.starts_with('.')
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err(Error::Rejected(format!("Ungültige LaTeX-Projekt-ID: {id}")));
    }
    Ok(vault.root().join(".lern").join("tex-build").join(id))
}

/// Validates a project-relative `.tex` main file path (no traversal, no leading `-` CLI flag).
pub fn pruefe_hauptdatei(hauptdatei: &str) -> Result<String> {
    let sauber = hauptdatei.trim().replace('\\', "/");
    if sauber.is_empty() || sauber.contains(['\0', '\n', '\r']) {
        return Err(Error::Rejected(
            "Ungültiger Dateiname für Hauptdatei.".into(),
        ));
    }
    let p = Path::new(&sauber);
    if p.is_absolute() {
        return Err(Error::Rejected(
            "Hauptdatei muss relativ zum Projektordner angegeben werden.".into(),
        ));
    }
    let mut teile = Vec::new();
    for comp in p.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg
                    .to_str()
                    .ok_or_else(|| Error::Rejected("Ungültiger UTF-8-Dateiname.".into()))?;
                if s.is_empty() || s.starts_with('-') {
                    return Err(Error::Rejected(format!(
                        "Ungültiger Hauptdatei-Bestandteil: {s}"
                    )));
                }
                teile.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(Error::Rejected(
                    "Hauptdatei darf den Projektordner nicht verlassen.".into(),
                ));
            }
        }
    }
    if teile.is_empty() {
        return Err(Error::Rejected("Keine Hauptdatei angegeben.".into()));
    }
    let norm = teile.join("/");
    if !norm.to_ascii_lowercase().ends_with(".tex") {
        return Err(Error::Rejected("Hauptdatei muss auf `.tex` enden.".into()));
    }
    Ok(norm)
}

fn hauptdatei_stamm(hauptdatei: &str) -> Result<String> {
    let norm = pruefe_hauptdatei(hauptdatei)?;
    Path::new(&norm)
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| Error::Rejected("Ungültiger Hauptdatei-Name.".into()))
}

/// Detects available LaTeX compilers (`tectonic` preferred, including local app data dir,
/// followed by system `latexmk` and `pdflatex`) and whether `synctex` CLI is present.
pub fn compiler_status(app_daten: Option<&Path>) -> CompilerStatus {
    let path_env = std::env::var_os("PATH");
    compiler_status_mit(app_daten, path_env.as_deref())
}

pub(crate) fn compiler_status_mit(
    app_daten: Option<&Path>,
    path_env: Option<&OsStr>,
) -> CompilerStatus {
    let mut verfuegbar = Vec::new();

    if let Some(pfad) = finde_tectonic(app_daten, path_env) {
        let version = probe_version(&pfad);
        verfuegbar.push(CompilerInfo {
            art: CompilerArt::Tectonic,
            pfad,
            version,
        });
    }
    for art in [CompilerArt::Latexmk, CompilerArt::Pdflatex] {
        if let Some(pfad) = finde_im_path(art.name(), path_env) {
            let version = probe_version(&pfad);
            verfuegbar.push(CompilerInfo { art, pfad, version });
        }
    }

    let aktiv = verfuegbar.first().cloned();
    let hinweis = aktiv.is_none().then(|| KEIN_COMPILER_MELDUNG.to_string());
    let synctex_cli = finde_im_path("synctex", path_env).is_some();

    CompilerStatus {
        aktiv,
        verfuegbar,
        synctex_cli,
        hinweis,
    }
}

fn binary_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

pub(crate) fn ist_ausfuehrbar(pfad: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(pfad) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn finde_tectonic(app_daten: Option<&Path>, path_env: Option<&OsStr>) -> Option<PathBuf> {
    let bin = binary_name("tectonic");
    if let Some(daten) = app_daten {
        for kandidat in [
            daten.join("tectonic").join(&bin),
            daten.join("bin").join(&bin),
            daten.join(&bin),
        ] {
            if ist_ausfuehrbar(&kandidat) {
                return Some(kandidat);
            }
        }
    }
    finde_im_path("tectonic", path_env)
}

pub(crate) fn finde_im_path(name: &str, path_env: Option<&OsStr>) -> Option<PathBuf> {
    let path_env = path_env?;
    let bin = binary_name(name);
    for dir in std::env::split_paths(path_env) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let kandidat = dir.join(&bin);
        if ist_ausfuehrbar(&kandidat) {
            return Some(kandidat);
        }
    }
    None
}

/// Resolves the compiler binary for a build without spawning `--version` probes or checking `synctex`.
fn finde_compiler(
    wahl: Option<CompilerArt>,
    app_daten: Option<&Path>,
    path_env: Option<&OsStr>,
) -> Option<(CompilerArt, PathBuf)> {
    let suche = |art: CompilerArt| match art {
        CompilerArt::Tectonic => finde_tectonic(app_daten, path_env),
        CompilerArt::Latexmk | CompilerArt::Pdflatex => finde_im_path(art.name(), path_env),
    };
    match wahl {
        Some(art) => suche(art).map(|pfad| (art, pfad)),
        None => [
            CompilerArt::Tectonic,
            CompilerArt::Latexmk,
            CompilerArt::Pdflatex,
        ]
        .into_iter()
        .find_map(|art| suche(art).map(|pfad| (art, pfad))),
    }
}

fn probe_version(pfad: &Path) -> Option<String> {
    let mut cmd = Command::new(pfad);
    cmd.arg("--version");
    ohne_konsole(&mut cmd);
    let lauf = prozess_ausfuehren(cmd, PROBE_TIMEOUT, None, 4 * 1024).ok()?;
    let kombiniert = if lauf.stdout.trim().is_empty() {
        &lauf.stderr
    } else {
        &lauf.stdout
    };
    kombiniert
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !ist_miktex_update_hinweis(l))
        .map(str::to_string)
}

/// Builds the compiler CLI arguments. Output always targets the isolated `build_dir`,
/// SyncTeX is enabled, interactive prompts are disabled, and shell-escape stays forbidden.
pub fn compiler_argumente(art: CompilerArt, build_dir: &Path, hauptdatei: &str) -> Vec<String> {
    let outdir = ohne_verbatim(build_dir).to_string_lossy().into_owned();
    match art {
        CompilerArt::Tectonic => vec![
            "--outdir".into(),
            outdir,
            "--synctex".into(),
            "--keep-logs".into(),
            "--".into(),
            hauptdatei.into(),
        ],
        CompilerArt::Latexmk => vec![
            "-norc".into(),
            "-pdf".into(),
            "-interaction=nonstopmode".into(),
            "-halt-on-error".into(),
            "-file-line-error".into(),
            "-synctex=1".into(),
            "-no-shell-escape".into(),
            format!("-outdir={outdir}"),
            hauptdatei.into(),
        ],
        CompilerArt::Pdflatex => vec![
            "-interaction=nonstopmode".into(),
            "-halt-on-error".into(),
            "-file-line-error".into(),
            "-synctex=1".into(),
            "-no-shell-escape".into(),
            format!("-output-directory={outdir}"),
            hauptdatei.into(),
        ],
    }
}

/// Compiles `hauptdatei` inside `projekt_ordner`, writing ALL build artifacts exclusively to
/// `<vault>/.lern/tex-build/<projekt-id>/`.
pub fn kompilieren(
    vault: &Vault,
    projekt_ordner: &Path,
    hauptdatei: &str,
    optionen: &KompilierOptionen,
) -> Result<KompilierErgebnis> {
    let path_env = std::env::var_os("PATH");
    kompilieren_mit_env(
        vault,
        projekt_ordner,
        hauptdatei,
        optionen,
        path_env.as_deref(),
    )
}

pub(crate) fn kompilieren_mit_env(
    vault: &Vault,
    projekt_ordner: &Path,
    hauptdatei: &str,
    optionen: &KompilierOptionen,
    path_env: Option<&OsStr>,
) -> Result<KompilierErgebnis> {
    let start = Instant::now();
    let haupt_norm = pruefe_hauptdatei(hauptdatei)?;
    let stem = hauptdatei_stamm(&haupt_norm)?;

    let projekt_canon = std::fs::canonicalize(projekt_ordner).map_err(io(projekt_ordner))?;
    if !projekt_canon.is_dir() {
        return Err(Error::Rejected("Projektpfad ist kein Ordner.".into()));
    }
    let quelle = projekt_canon.join(&haupt_norm);
    let quelle_canon = std::fs::canonicalize(&quelle).map_err(io(&quelle))?;
    if !quelle_canon.starts_with(&projekt_canon) || !quelle_canon.is_file() {
        return Err(Error::Rejected(
            "Hauptdatei liegt außerhalb des Projektordners.".into(),
        ));
    }

    let id = projekt_id(&projekt_canon);
    let build_dir = build_ordner(vault, &id)?;
    std::fs::create_dir_all(&build_dir).map_err(io(&build_dir))?;

    let pdf_ziel = build_dir.join(format!("{stem}.pdf"));
    let pdf_sicherung = build_dir.join(format!("{stem}.ok.pdf"));
    if ist_gueltiges_pdf(&pdf_ziel) && !ist_gueltiges_pdf(&pdf_sicherung) {
        if let Ok(bytes) = std::fs::read(&pdf_ziel) {
            let _ = write_atomic(&pdf_sicherung, &bytes);
        }
    }

    let gewaehlt = finde_compiler(optionen.compiler, optionen.app_daten.as_deref(), path_env);

    let Some((compiler_art, compiler_pfad)) = gewaehlt else {
        let (pdf_pfad, pdf_veraltet) = letztes_gueltiges_pdf(&pdf_ziel, &pdf_sicherung, false);
        let synctex_pfad = synctex_datei(&build_dir, &haupt_norm);
        let hinweis = match optionen.compiler {
            Some(art) => format!(
                "Gewählter LaTeX-Compiler ({}) nicht gefunden. {KEIN_COMPILER_MELDUNG}",
                art.name()
            ),
            None => KEIN_COMPILER_MELDUNG.to_string(),
        };
        return Ok(KompilierErgebnis {
            status: KompilierStatus::KeinCompiler,
            ok: false,
            compiler: None,
            dauer_ms: start.elapsed().as_millis() as u64,
            projekt_id: id,
            build_ordner: build_dir,
            pdf_pfad,
            pdf_veraltet,
            synctex_pfad,
            meldungen: Vec::new(),
            fehler_anzahl: 0,
            warnung_anzahl: 0,
            hinweis: Some(hinweis),
            roh_log: String::new(),
        });
    };

    if optionen
        .abbruch
        .as_ref()
        .is_some_and(|flag| flag.load(Ordering::Relaxed))
    {
        let (pdf_pfad, pdf_veraltet) = letztes_gueltiges_pdf(&pdf_ziel, &pdf_sicherung, false);
        let synctex_pfad = synctex_datei(&build_dir, &haupt_norm);
        return Ok(KompilierErgebnis {
            status: KompilierStatus::Abgebrochen,
            ok: false,
            compiler: Some(compiler_art),
            dauer_ms: start.elapsed().as_millis() as u64,
            projekt_id: id,
            build_ordner: build_dir,
            pdf_pfad,
            pdf_veraltet,
            synctex_pfad,
            meldungen: Vec::new(),
            fehler_anzahl: 0,
            warnung_anzahl: 0,
            hinweis: Some("Kompilieren wurde abgebrochen.".into()),
            roh_log: String::new(),
        });
    }

    // Drop any stale `.log` and `.pdf` before spawning (last valid PDF is already backed up in
    // `pdf_sicherung`) so a timeout, cancellation, or early exit never reuses old artifacts or
    // mistakes a stale PDF for a freshly generated one.
    let log_pfad = build_dir.join(format!("{stem}.log"));
    let _ = crate::atomic::remove_file(&log_pfad);
    let _ = crate::atomic::remove_file(&pdf_ziel);

    let arbeits_dir = ohne_verbatim(&projekt_canon);
    let baue_cmd = || {
        let mut cmd = Command::new(&compiler_pfad);
        cmd.current_dir(&arbeits_dir);
        cmd.args(compiler_argumente(compiler_art, &build_dir, &haupt_norm));
        // Paranoid Kpathsea mode prevents TeX from reading or writing outside the project/build dirs.
        cmd.env("openin_any", "p").env("openout_any", "p");
        ohne_konsole(&mut cmd);
        cmd
    };

    let mut lauf = prozess_ausfuehren(
        baue_cmd(),
        optionen.timeout,
        optionen.abbruch.as_deref(),
        MAX_LOG_BYTES,
    )?;
    // latexmk caches prior failures in `.fdb_latexmk` and skips pdflatex without writing a fresh
    // `.log`; drop the cache and retry once so the real TeX error is reported.
    const LATEXMK_CACHE_FEHLER: &str = "gave an error in previous invocation of latexmk";
    let abgebrochen_flag = optionen
        .abbruch
        .as_ref()
        .is_some_and(|flag| flag.load(Ordering::Relaxed));
    if compiler_art == CompilerArt::Latexmk
        && !lauf.erfolgreich
        && !lauf.abgebrochen
        && !lauf.zeitueberschreitung
        && !abgebrochen_flag
        && (lauf.stdout.contains(LATEXMK_CACHE_FEHLER)
            || lauf.stderr.contains(LATEXMK_CACHE_FEHLER))
    {
        let _ = crate::atomic::remove_file(&build_dir.join(format!("{stem}.fdb_latexmk")));
        let _ = crate::atomic::remove_file(&log_pfad);
        if let Some(rest) = optionen
            .timeout
            .checked_sub(start.elapsed())
            .filter(|d| !d.is_zero())
        {
            lauf =
                prozess_ausfuehren(baue_cmd(), rest, optionen.abbruch.as_deref(), MAX_LOG_BYTES)?;
        }
    }
    let dauer_ms = start.elapsed().as_millis() as u64;

    let datei_log = if lauf.abgebrochen || lauf.zeitueberschreitung {
        None
    } else {
        lies_begrenzt(&log_pfad, MAX_LOG_BYTES)
    };
    let roh_log = fuege_logs_zusammen(&lauf.stdout, &lauf.stderr, datei_log.as_deref());
    let mut meldungen = log_parsen(&roh_log);
    let mut fehler_anzahl = meldungen
        .iter()
        .filter(|m| m.schwere == LogSchwere::Fehler)
        .count();
    let mut warnung_anzahl = meldungen
        .iter()
        .filter(|m| m.schwere == LogSchwere::Warnung)
        .count();
    let miktex_hinweis = hat_miktex_update_hinweis(&roh_log);
    let frisches_pdf = ist_gueltiges_pdf(&pdf_ziel);
    let miktex_erfolg = !lauf.erfolgreich
        && frisches_pdf
        && miktex_hinweis
        && fehler_anzahl == 0
        && !hat_fehler_hinweis_im_log(&roh_log);

    let (status, ok, pdf_pfad, pdf_veraltet, hinweis) = if lauf.abgebrochen {
        let (pdf, veraltet) = letztes_gueltiges_pdf(&pdf_ziel, &pdf_sicherung, true);
        (
            KompilierStatus::Abgebrochen,
            false,
            pdf,
            veraltet,
            Some("Kompilieren wurde abgebrochen.".into()),
        )
    } else if lauf.zeitueberschreitung {
        let (pdf, veraltet) = letztes_gueltiges_pdf(&pdf_ziel, &pdf_sicherung, true);
        (
            KompilierStatus::Zeitueberschreitung,
            false,
            pdf,
            veraltet,
            Some(format!(
                "Kompilieren nach {} s abgebrochen (Zeitlimit überschritten).",
                optionen.timeout.as_secs()
            )),
        )
    } else if (lauf.erfolgreich && frisches_pdf) || miktex_erfolg {
        if let Ok(bytes) = std::fs::read(&pdf_ziel) {
            let _ = write_atomic(&pdf_sicherung, &bytes);
        }
        let hinweis = if miktex_hinweis {
            meldungen.push(LogMeldung {
                schwere: LogSchwere::Warnung,
                datei: None,
                zeile: None,
                text: MIKTEX_UPDATE_HINWEIS.to_string(),
            });
            warnung_anzahl += 1;
            Some(MIKTEX_UPDATE_HINWEIS.to_string())
        } else {
            None
        };
        (KompilierStatus::Ok, true, Some(pdf_ziel), false, hinweis)
    } else {
        let (pdf, veraltet) = letztes_gueltiges_pdf(&pdf_ziel, &pdf_sicherung, true);
        if fehler_anzahl == 0 {
            meldungen.push(LogMeldung {
                schwere: LogSchwere::Fehler,
                datei: None,
                zeile: None,
                text: fallback_fehler_text(&roh_log, lauf.exit_code, lauf.erfolgreich),
            });
            fehler_anzahl = 1;
        }
        let msg = format!("Kompilieren fehlgeschlagen ({fehler_anzahl} Fehler).");
        (KompilierStatus::Fehler, false, pdf, veraltet, Some(msg))
    };

    let synctex_pfad = synctex_datei(&build_dir, &haupt_norm);
    Ok(KompilierErgebnis {
        status,
        ok,
        compiler: Some(compiler_art),
        dauer_ms,
        projekt_id: id,
        build_ordner: build_dir,
        pdf_pfad,
        pdf_veraltet,
        synctex_pfad,
        meldungen,
        fehler_anzahl,
        warnung_anzahl,
        hinweis,
        roh_log,
    })
}

/// Checks both the `%PDF-` header and a `%%EOF` marker in the last 1024 bytes so truncated or
/// interrupted compiler outputs are never mistaken for a complete PDF.
pub(crate) fn ist_gueltiges_pdf(pfad: &Path) -> bool {
    let Ok(mut datei) = std::fs::File::open(pfad) else {
        return false;
    };
    let Ok(meta) = datei.metadata() else {
        return false;
    };
    let len = meta.len();
    if len < 10 {
        return false;
    }
    let mut kopf = [0u8; 5];
    if datei.read_exact(&mut kopf).is_err() || &kopf != b"%PDF-" {
        return false;
    }
    let schwanz_len = len.min(1024) as usize;
    if datei
        .seek(SeekFrom::Start(len - schwanz_len as u64))
        .is_err()
    {
        return false;
    }
    let mut schwanz = vec![0u8; schwanz_len];
    if datei.read_exact(&mut schwanz).is_err() {
        return false;
    }
    schwanz.windows(5).any(|w| w == b"%%EOF")
}

fn letztes_gueltiges_pdf(
    pdf_ziel: &Path,
    pdf_sicherung: &Path,
    compiler_lief: bool,
) -> (Option<PathBuf>, bool) {
    if ist_gueltiges_pdf(pdf_sicherung) {
        // Always restore atomically from the verified backup so a truncated or error PDF from
        // the failed run never remains at `pdf_ziel`.
        if let Ok(bytes) = std::fs::read(pdf_sicherung) {
            if write_atomic(pdf_ziel, &bytes).is_ok() {
                return (Some(pdf_ziel.to_path_buf()), true);
            }
        }
        return (Some(pdf_sicherung.to_path_buf()), true);
    }
    if compiler_lief {
        let _ = crate::atomic::remove_file(pdf_ziel);
        return (None, false);
    }
    if ist_gueltiges_pdf(pdf_ziel) {
        return (Some(pdf_ziel.to_path_buf()), true);
    }
    (None, false)
}

fn lies_begrenzt(pfad: &Path, limit: u64) -> Option<String> {
    let f = std::fs::File::open(pfad).ok()?;
    let mut buf = Vec::new();
    f.take(limit).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn fuege_logs_zusammen(stdout: &str, stderr: &str, datei_log: Option<&str>) -> String {
    let mut teile = Vec::new();
    if !stdout.trim().is_empty() {
        teile.push(stdout.trim_end());
    }
    if !stderr.trim().is_empty() {
        teile.push(stderr.trim_end());
    }
    if let Some(log) = datei_log.filter(|s| !s.trim().is_empty()) {
        teile.push(log.trim_end());
    }
    teile.join("\n")
}

const MIKTEX_UPDATE_HINWEIS: &str = "MiKTeX-Hinweis: Noch nicht nach MiKTeX-Updates gesucht (MiKTeX Console öffnen und Updates prüfen).";

const FALLBACK_FEHLER_HINWEISE: &[&str] = &[
    "fatal",
    "error",
    "return code",
    "not found",
    "can't find",
    "emergency",
    "no pages",
    "failed",
];

fn ist_miktex_update_hinweis(zeile: &str) -> bool {
    let klein = zeile.trim().to_ascii_lowercase();
    klein.contains("major issue:") && klein.contains("miktex") && klein.contains("update")
}

fn hat_miktex_update_hinweis(roh_log: &str) -> bool {
    roh_log.lines().any(ist_miktex_update_hinweis)
}

fn gefilterte_log_zeilen(roh_log: &str) -> Vec<&str> {
    let ist_rauschen = |klein: &str| {
        klein.is_empty()
            || klein.starts_with("running '")
            || klein.starts_with("latexmk: sometimes")
            || klein.starts_with("latexmk: errors, so i did not complete")
            || klein.starts_with("collected error summary")
            || klein.starts_with("refer to '")
            || klein.contains("to try to force complete processing")
            || klein.contains("correct the file(s) that caused")
            || klein.contains("rerun latexmk")
            || klein.contains("clean out generated files before rerunning")
            || klein == "file:line:error style messages enabled."
            || klein == "%&-line parsing enabled."
            || klein.starts_with("package: infwarerr")
            || klein == "entering extended mode"
            || (klein.starts_with("this is ") && klein.contains("version "))
            || ist_miktex_update_hinweis(klein)
    };
    let mut gefiltert = Vec::new();
    let mut in_sometimes = false;
    for roh in roh_log.lines() {
        let klein_roh = roh.to_ascii_lowercase();
        let klein = klein_roh.trim();
        if klein.starts_with("latexmk: sometimes") {
            in_sometimes = true;
            continue;
        }
        if in_sometimes {
            if !klein.is_empty() && (roh.starts_with(' ') || roh.starts_with('\t')) {
                continue;
            }
            in_sometimes = false;
        }
        if !ist_rauschen(klein) {
            gefiltert.push(roh.trim());
        }
    }
    gefiltert
}

fn hat_fehler_hinweis_im_log(roh_log: &str) -> bool {
    gefilterte_log_zeilen(roh_log).into_iter().any(|l| {
        let klein = l.to_ascii_lowercase();
        FALLBACK_FEHLER_HINWEISE.iter().any(|h| klein.contains(h))
    })
}

fn fallback_fehler_text(roh_log: &str, exit_code: Option<i32>, erfolgreich: bool) -> String {
    if erfolgreich {
        return "Kompilieren abgeschlossen, aber es wurde keine gültige PDF-Datei erzeugt.".into();
    }
    let gefiltert = gefilterte_log_zeilen(roh_log);
    // Search from the end because TeX and latexmk print the actual failure near the tail.
    let treffer = gefiltert
        .iter()
        .rev()
        .copied()
        .find(|l| {
            let klein = l.to_ascii_lowercase();
            FALLBACK_FEHLER_HINWEISE.iter().any(|h| klein.contains(h))
        })
        .or_else(|| gefiltert.last().copied());
    match treffer {
        Some(zeile) if zeile.chars().count() > 240 => {
            let kurz: String = zeile.chars().take(240).collect();
            format!("{kurz}…")
        }
        Some(zeile) => zeile.to_string(),
        None => {
            let basis = match exit_code {
                Some(code) => format!("Kompilieren fehlgeschlagen (Exit-Code {code})."),
                None => "Kompilieren fehlgeschlagen. Prüfe das Compiler-Log.".into(),
            };
            if hat_miktex_update_hinweis(roh_log) {
                format!("{basis} {MIKTEX_UPDATE_HINWEIS}")
            } else {
                basis
            }
        }
    }
}

pub(crate) struct ProzessAusgabe {
    pub(crate) erfolgreich: bool,
    pub(crate) exit_code: Option<i32>,
    pub(crate) zeitueberschreitung: bool,
    pub(crate) abgebrochen: bool,
    pub(crate) stdout: String,
    pub(crate) stderr: String,
}

/// Runs `cmd` while draining stdout/stderr on dedicated reader threads so large compiler logs
/// never deadlock OS pipe buffers, enforcing `timeout` and cooperative `abbruch`.
pub(crate) fn prozess_ausfuehren(
    mut cmd: Command,
    timeout: Duration,
    abbruch: Option<&AtomicBool>,
    max_bytes: u64,
) -> Result<ProzessAusgabe> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Retry briefly on ETXTBSY: a concurrent fork can inherit a freshly written script's fd.
    let mut kind = {
        let mut versuch = 0u8;
        loop {
            match cmd.spawn() {
                Ok(k) => break k,
                Err(e) if e.kind() == std::io::ErrorKind::ExecutableFileBusy && versuch < 10 => {
                    versuch += 1;
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(e) => {
                    return Err(Error::Rejected(format!(
                        "Prozess konnte nicht gestartet werden: {e}"
                    )));
                }
            }
        }
    };

    let stdout_handle = kind.stdout.take().map(|out| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = out.take(max_bytes).read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        })
    });
    let stderr_handle = kind.stderr.take().map(|err| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = err.take(max_bytes).read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        })
    });

    let start = Instant::now();
    let mut zeitueberschreitung = false;
    let mut abgebrochen = false;
    let (erfolgreich, exit_code) = loop {
        if abbruch.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            abgebrochen = true;
            let _ = kind.kill();
            let _ = kind.wait();
            break (false, None);
        }
        match kind.try_wait() {
            Ok(Some(status)) => break (status.success(), status.code()),
            Ok(None) if start.elapsed() < timeout => std::thread::sleep(POLL_INTERVALL),
            Ok(None) => {
                zeitueberschreitung = true;
                let _ = kind.kill();
                let _ = kind.wait();
                break (false, None);
            }
            Err(_) => {
                let _ = kind.kill();
                let _ = kind.wait();
                break (false, None);
            }
        }
    };

    // On timeout/cancellation an orphaned grandchild (e.g. pdflatex under latexmk) may still hold
    // pipes open; avoid blocking the caller waiting for EOF after killing the direct child.
    let (stdout, stderr) = if zeitueberschreitung || abgebrochen {
        (String::new(), String::new())
    } else {
        let stdout = stdout_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        let stderr = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        (stdout, stderr)
    };

    Ok(ProzessAusgabe {
        erfolgreich,
        exit_code,
        zeitueberschreitung,
        abgebrochen,
        stdout,
        stderr,
    })
}

/// Finds `<stem>.synctex.gz` (preferred) or `<stem>.synctex` inside `build_ordner`.
pub fn synctex_datei(build_ordner: &Path, hauptdatei: &str) -> Option<PathBuf> {
    let stem = hauptdatei_stamm(hauptdatei).ok()?;
    for endung in ["synctex.gz", "synctex"] {
        let kandidat = build_ordner.join(format!("{stem}.{endung}"));
        if kandidat.is_file() {
            return Some(kandidat);
        }
    }
    None
}

/// Forward SyncTeX jump (`(file, 1-based line) -> PDF box`).
/// Uses the pure-Rust `SyncTex` parser first (works without any external `synctex` binary),
/// falling back to the `synctex` CLI only if pure-Rust lookup fails and the CLI is installed.
pub fn synctex_vorwaerts(
    build_ordner: &Path,
    projekt_ordner: &Path,
    hauptdatei: &str,
    datei: &str,
    zeile: u32,
) -> Result<Option<PdfStelle>> {
    let path_env = std::env::var_os("PATH");
    synctex_vorwaerts_mit_env(
        build_ordner,
        projekt_ordner,
        hauptdatei,
        datei,
        zeile,
        path_env.as_deref(),
    )
}

fn synctex_cli(
    build_ordner: &Path,
    projekt_ordner: &Path,
    haupt_norm: &str,
    path_env: Option<&OsStr>,
    args: impl FnOnce(&str) -> Vec<String>,
) -> Result<Option<String>> {
    let Some(cli) = finde_im_path("synctex", path_env) else {
        return Ok(None);
    };
    let stem = hauptdatei_stamm(haupt_norm)?;
    let pdf = build_ordner.join(format!("{stem}.pdf"));
    if !pdf.is_file() {
        return Ok(None);
    }
    let mut cmd = Command::new(cli);
    cmd.current_dir(ohne_verbatim(projekt_ordner));
    cmd.args(args(&ohne_verbatim(&pdf).to_string_lossy()));
    ohne_konsole(&mut cmd);
    let Ok(lauf) = prozess_ausfuehren(cmd, PROBE_TIMEOUT, None, 256 * 1024) else {
        return Ok(None);
    };
    Ok(lauf.erfolgreich.then_some(lauf.stdout))
}

pub(crate) fn synctex_vorwaerts_mit_env(
    build_ordner: &Path,
    projekt_ordner: &Path,
    hauptdatei: &str,
    datei: &str,
    zeile: u32,
    path_env: Option<&OsStr>,
) -> Result<Option<PdfStelle>> {
    let haupt_norm = pruefe_hauptdatei(hauptdatei)?;
    if zeile == 0 || datei.trim().is_empty() || datei.contains(['\0', '\n', '\r']) {
        return Ok(None);
    }
    let Some(st_pfad) = synctex_datei(build_ordner, &haupt_norm) else {
        return Ok(None);
    };
    if let Ok(st) = SyncTex::laden(&st_pfad) {
        if let Some(stelle) = st.vorwaerts(datei, zeile) {
            return Ok(Some(stelle));
        }
    }

    // Clean fallback when pure-Rust lookup found nothing: try `synctex` CLI if installed.
    let Some(stdout) = synctex_cli(build_ordner, projekt_ordner, &haupt_norm, path_env, |pdf| {
        vec![
            "view".into(),
            "-i".into(),
            format!("{zeile}:0:{datei}"),
            "-o".into(),
            pdf.into(),
        ]
    })?
    else {
        return Ok(None);
    };
    Ok(parse_synctex_view_ausgabe(&stdout))
}

/// Inverse SyncTeX jump (`(1-based page, x_pt, y_pt) -> (project-relative file, 1-based line)`).
/// Uses the pure-Rust `SyncTex` parser first (works without any external `synctex` binary),
/// falling back to the `synctex` CLI only if needed and available.
pub fn synctex_rueckwaerts(
    build_ordner: &Path,
    projekt_ordner: &Path,
    hauptdatei: &str,
    seite: u32,
    x: f64,
    y: f64,
) -> Result<Option<QuellStelle>> {
    let path_env = std::env::var_os("PATH");
    synctex_rueckwaerts_mit_env(
        build_ordner,
        projekt_ordner,
        hauptdatei,
        seite,
        x,
        y,
        path_env.as_deref(),
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn synctex_rueckwaerts_mit_env(
    build_ordner: &Path,
    projekt_ordner: &Path,
    hauptdatei: &str,
    seite: u32,
    x: f64,
    y: f64,
    path_env: Option<&OsStr>,
) -> Result<Option<QuellStelle>> {
    let haupt_norm = pruefe_hauptdatei(hauptdatei)?;
    if seite == 0 || !x.is_finite() || !y.is_finite() {
        return Ok(None);
    }
    let Some(st_pfad) = synctex_datei(build_ordner, &haupt_norm) else {
        return Ok(None);
    };
    if let Ok(st) = SyncTex::laden(&st_pfad) {
        if let Some(stelle) = st.rueckwaerts(seite, x, y) {
            return Ok(Some(QuellStelle {
                datei: relativ_zu_projekt(&stelle.datei, projekt_ordner),
                zeile: stelle.zeile,
            }));
        }
    }

    let Some(stdout) = synctex_cli(build_ordner, projekt_ordner, &haupt_norm, path_env, |pdf| {
        vec![
            "edit".into(),
            "-o".into(),
            format!("{seite}:{x:.2}:{y:.2}:{pdf}"),
        ]
    })?
    else {
        return Ok(None);
    };
    Ok(parse_synctex_edit_ausgabe(&stdout).map(|s| QuellStelle {
        datei: relativ_zu_projekt(&s.datei, projekt_ordner),
        zeile: s.zeile,
    }))
}

fn relativ_zu_projekt(datei: &str, projekt_ordner: &Path) -> String {
    let sauber = normiere_system_pfad(Path::new(datei.trim()));
    let mut kandidaten = vec![normiere_system_pfad(projekt_ordner)];
    if let Ok(canon) = std::fs::canonicalize(projekt_ordner) {
        let c = normiere_system_pfad(&canon);
        if !kandidaten.contains(&c) {
            kandidaten.push(c);
        }
    }
    for basis in kandidaten {
        let praefix = if basis.ends_with('/') {
            basis
        } else {
            format!("{basis}/")
        };
        if let Some(rel) = sauber.strip_prefix(&praefix) {
            return normiere_relativ_pfad(rel);
        }
    }
    normiere_relativ_pfad(&sauber)
}

/// Parses `synctex view` CLI output (`Page:`, `h:`, `v:`, `W:`, `H:`).
pub fn parse_synctex_view_ausgabe(text: &str) -> Option<PdfStelle> {
    let mut seite = None;
    let mut x = None;
    let mut v = None;
    let mut w = 0.0_f64;
    let mut h = 0.0_f64;
    let mut in_ergebnis = false;

    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    for zeile in text.lines().map(str::trim) {
        if zeile == "SyncTeX result begin" {
            in_ergebnis = true;
            continue;
        }
        if zeile == "SyncTeX result end" {
            break;
        }
        if !in_ergebnis {
            continue;
        }
        if let Some(val) = zeile.strip_prefix("Page:") {
            if seite.is_some() {
                break;
            }
            seite = val.trim().parse::<u32>().ok();
        } else if let Some(val) = zeile.strip_prefix("h:") {
            x = val.trim().parse::<f64>().ok().filter(|n| n.is_finite());
        } else if let Some(val) = zeile.strip_prefix("v:") {
            v = val.trim().parse::<f64>().ok().filter(|n| n.is_finite());
        } else if let Some(val) = zeile.strip_prefix("W:") {
            if let Ok(n) = val.trim().parse::<f64>() {
                if n.is_finite() {
                    w = n.max(0.0);
                }
            }
        } else if let Some(val) = zeile.strip_prefix("H:") {
            if let Ok(n) = val.trim().parse::<f64>() {
                if n.is_finite() {
                    h = n.max(0.0);
                }
            }
        }
    }

    let (seite, x, v) = (seite?, x?, v?);
    Some(PdfStelle {
        seite,
        x,
        y: v - h,
        w,
        h,
    })
}

/// Parses `synctex edit` CLI output (`Input:`, `Line:`).
pub fn parse_synctex_edit_ausgabe(text: &str) -> Option<QuellStelle> {
    let mut datei = None;
    let mut zeile_nr = None;
    let mut in_ergebnis = false;

    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    for zeile in text.lines().map(str::trim) {
        if zeile == "SyncTeX result begin" {
            in_ergebnis = true;
            continue;
        }
        if zeile == "SyncTeX result end" {
            break;
        }
        if !in_ergebnis {
            continue;
        }
        if let Some(val) = zeile.strip_prefix("Input:") {
            let v = val.trim();
            if !v.is_empty() {
                datei = Some(v.to_string());
            }
        } else if let Some(val) = zeile.strip_prefix("Line:") {
            zeile_nr = val.trim().parse::<u32>().ok().filter(|&n| n > 0);
        }
    }

    Some(QuellStelle {
        datei: datei?,
        zeile: zeile_nr?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[cfg(unix)]
    fn schreibe_fake_binary(dir: &Path, name: &str, skript: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let pfad = dir.join(name);
        let tmp = dir.join(format!(".{name}.tmp"));
        std::fs::write(&tmp, skript).unwrap();
        let mut perms = std::fs::metadata(&tmp).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&tmp, perms).unwrap();
        std::fs::rename(&tmp, &pfad).unwrap();
        pfad
    }

    #[test]
    fn build_dir_is_strictly_isolated_under_dot_lern_tex_build() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("Labor Protokoll 1");
        std::fs::create_dir_all(&projekt).unwrap();

        let id = projekt_id(&projekt);
        assert!(id.starts_with("labor-protokoll-1-"), "{id}");
        assert!(id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));

        let build = build_ordner(&vault, &id).unwrap();
        assert_eq!(
            build,
            vault.root().join(".lern").join("tex-build").join(&id)
        );

        // Traversal or invalid IDs are rejected.
        for schlecht in ["", "..", "../escape", ".hidden", "a/b", "a\\b"] {
            assert!(build_ordner(&vault, schlecht).is_err(), "{schlecht}");
        }
    }

    #[test]
    fn compiler_detection_returns_structured_hint_without_installed_tex() {
        let leer_app = tempfile::tempdir().unwrap();
        let status = compiler_status_mit(Some(leer_app.path()), Some(OsStr::new("")));
        assert!(status.aktiv.is_none());
        assert!(status.verfuegbar.is_empty());
        assert!(!status.synctex_cli);
        assert!(status
            .hinweis
            .as_deref()
            .is_some_and(|h| h.contains("Kein LaTeX-Compiler gefunden")));
    }

    #[test]
    fn compile_without_compiler_returns_kein_compiler_and_clean_message() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("test-tex");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(
            projekt.join("main.tex"),
            "\\documentclass{article}\\begin{document}Hi\\end{document}\n",
        )
        .unwrap();

        let app_daten = tempfile::tempdir().unwrap();
        let opt = KompilierOptionen {
            app_daten: Some(app_daten.path().to_path_buf()),
            ..Default::default()
        };
        let erg =
            kompilieren_mit_env(&vault, &projekt, "main.tex", &opt, Some(OsStr::new(""))).unwrap();
        assert_eq!(erg.status, KompilierStatus::KeinCompiler);
        assert!(!erg.ok);
        assert!(erg.compiler.is_none());
        assert!(erg
            .hinweis
            .as_deref()
            .is_some_and(|h| h.contains("Kein LaTeX-Compiler gefunden")));
        assert!(erg
            .build_ordner
            .starts_with(vault.root().join(".lern").join("tex-build")));
    }

    #[test]
    fn hauptdatei_validation_rejects_traversal_flags_and_non_tex() {
        assert_eq!(pruefe_hauptdatei("main.tex").unwrap(), "main.tex");
        assert_eq!(
            pruefe_hauptdatei("./kapitel/main.tex").unwrap(),
            "kapitel/main.tex"
        );
        for schlecht in [
            "",
            "../main.tex",
            "/etc/passwd.tex",
            "-shell-escape.tex",
            "main.pdf",
            "kapitel/-bad.tex",
        ] {
            assert!(pruefe_hauptdatei(schlecht).is_err(), "{schlecht}");
        }
    }

    #[test]
    fn compiler_arguments_enforce_isolated_outdir_synctex_and_no_shell_escape() {
        let build = Path::new("/tmp/vault/.lern/tex-build/demo-1234567890ab");

        let tec = compiler_argumente(CompilerArt::Tectonic, build, "main.tex");
        assert!(tec.contains(&"--outdir".to_string()));
        assert!(tec.contains(&"--synctex".to_string()));
        assert!(!tec.iter().any(|a| a.contains("shell-escape")));

        let lmk = compiler_argumente(CompilerArt::Latexmk, build, "main.tex");
        assert!(lmk.iter().any(|a| a == "-norc"));
        assert!(lmk.iter().any(|a| a == "-no-shell-escape"));
        assert!(lmk.iter().any(|a| a == "-synctex=1"));
        assert!(lmk.iter().any(|a| a.starts_with("-outdir=")));

        let pdf = compiler_argumente(CompilerArt::Pdflatex, build, "main.tex");
        assert!(pdf.iter().any(|a| a == "-no-shell-escape"));
        assert!(pdf.iter().any(|a| a == "-synctex=1"));
        assert!(pdf.iter().any(|a| a.starts_with("-output-directory=")));
    }

    #[test]
    fn synctex_cli_output_parsers_extract_forward_and_inverse_positions() {
        let view = "\
This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:main.pdf
Page:2
x:72.000000
y:150.000000
h:72.000000
v:150.000000
W:240.500000
H:12.000000
before:
offset:0
middle:
after:
SyncTeX result end
";
        let stelle = parse_synctex_view_ausgabe(view).unwrap();
        assert_eq!(stelle.seite, 2);
        assert!((stelle.x - 72.0).abs() < 1e-6);
        assert!((stelle.y - 138.0).abs() < 1e-6);
        assert!((stelle.w - 240.5).abs() < 1e-6);
        assert!((stelle.h - 12.0).abs() < 1e-6);

        let edit = "\
SyncTeX result begin
Output:main.pdf
Input:/tmp/proj/kapitel/einleitung.tex
Line:42
Column:-1
Offset:0
Context:
SyncTeX result end
";
        let quelle = parse_synctex_edit_ausgabe(edit).unwrap();
        assert_eq!(quelle.datei, "/tmp/proj/kapitel/einleitung.tex");
        assert_eq!(quelle.zeile, 42);
    }

    #[test]
    fn synctex_lookup_uses_pure_rust_without_synctex_binary_and_relativizes_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let projekt = tmp.path().join("mein-projekt");
        let build = tmp.path().join("build");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::create_dir_all(&build).unwrap();

        let synctex_text = format!(
            "SyncTeX Version:1\n\
             Input:1:{}/kapitel/einleitung.tex\n\
             Output:main.pdf\n\
             Magnification:1000\n\
             Unit:1\n\
             X Offset:0\n\
             Y Offset:0\n\
             Content:\n\
             {{1\n\
             (1,19:4718592,7864320:13107200,786432,131072\n\
             )\n\
             }}1\n\
             Postamble:\n",
            projekt.to_string_lossy().replace('\\', "/")
        );
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(synctex_text.as_bytes()).unwrap();
        let gz = enc.finish().unwrap();
        std::fs::write(build.join("main.synctex.gz"), gz).unwrap();

        // Empty PATH proves no `synctex` CLI binary is needed.
        let vor = synctex_vorwaerts_mit_env(
            &build,
            &projekt,
            "main.tex",
            "kapitel/einleitung.tex",
            19,
            Some(OsStr::new("")),
        )
        .unwrap()
        .unwrap();
        assert_eq!(vor.seite, 1);
        assert!((vor.x - 72.0).abs() < 1e-6);

        let rueck = synctex_rueckwaerts_mit_env(
            &build,
            &projekt,
            "main.tex",
            1,
            100.0,
            114.0,
            Some(OsStr::new("")),
        )
        .unwrap()
        .unwrap();
        assert_eq!(rueck.datei, "kapitel/einleitung.tex");
        assert_eq!(rueck.zeile, 19);

        // Missing synctex file returns Ok(None) cleanly without error.
        let leer = tempfile::tempdir().unwrap();
        assert_eq!(
            synctex_vorwaerts_mit_env(
                leer.path(),
                &projekt,
                "main.tex",
                "main.tex",
                1,
                Some(OsStr::new(""))
            )
            .unwrap(),
            None
        );
    }

    #[cfg(unix)]
    #[test]
    fn detects_local_tectonic_before_system_fallbacks_and_isolates_artifacts() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("versuch");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(
            projekt.join("main.tex"),
            "\\documentclass{article}\\begin{document}Hallo\\end{document}\n",
        )
        .unwrap();

        let app_daten = tempfile::tempdir().unwrap();
        let tec_dir = app_daten.path().join("tectonic");
        std::fs::create_dir_all(&tec_dir).unwrap();
        schreibe_fake_binary(
            &tec_dir,
            "tectonic",
            "#!/bin/sh\n\
             if [ \"$1\" = \"--version\" ]; then echo \"Tectonic 0.15.0\"; exit 0; fi\n\
             outdir=\"\"\n\
             while [ $# -gt 0 ]; do\n\
               if [ \"$1\" = \"--outdir\" ]; then outdir=\"$2\"; shift 2; continue; fi\n\
               shift\n\
             done\n\
             printf '%%PDF-1.4\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
             printf 'aux' > \"$outdir/main.aux\"\n\
             printf 'LaTeX Warning: Unused label on input line 3.\\n' > \"$outdir/main.log\"\n\
             printf 'SyncTeX Version:1\\nInput:1:./main.tex\\nContent:\\n{1\\n(1,5:4718592,7864320:13107200,786432,0\\n)\\n}1\\nPostamble:\\n' > \"$outdir/main.synctex\"\n\
             exit 0\n",
        );

        let sys_bin = tempfile::tempdir().unwrap();
        schreibe_fake_binary(
            sys_bin.path(),
            "pdflatex",
            "#!/bin/sh\necho \"pdfTeX 3.14\"\nexit 0\n",
        );

        let status = compiler_status_mit(Some(app_daten.path()), Some(sys_bin.path().as_os_str()));
        assert_eq!(status.aktiv.as_ref().unwrap().art, CompilerArt::Tectonic);
        assert_eq!(
            status.aktiv.as_ref().unwrap().version.as_deref(),
            Some("Tectonic 0.15.0")
        );
        assert_eq!(status.verfuegbar.len(), 2);
        assert_eq!(status.verfuegbar[1].art, CompilerArt::Pdflatex);

        let opt = KompilierOptionen {
            app_daten: Some(app_daten.path().to_path_buf()),
            ..Default::default()
        };
        let erg = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt,
            Some(sys_bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg.status, KompilierStatus::Ok);
        assert!(erg.ok);
        assert_eq!(erg.compiler, Some(CompilerArt::Tectonic));
        assert_eq!(erg.warnung_anzahl, 1);
        assert_eq!(erg.fehler_anzahl, 0);
        assert!(erg.pdf_pfad.as_ref().unwrap().is_file());
        assert!(erg.synctex_pfad.as_ref().unwrap().is_file());
        assert!(erg
            .build_ordner
            .starts_with(vault.root().join(".lern").join("tex-build")));

        // Vault project directory must stay 100% clean (only main.tex, zero build artifacts).
        let eintraege: Vec<String> = std::fs::read_dir(&projekt)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(eintraege, vec!["main.tex".to_string()]);
    }

    #[cfg(unix)]
    #[test]
    fn failed_build_preserves_last_valid_pdf_and_parses_errors() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("fehler-test");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(projekt.join("main.tex"), "\\documentclass{article}\n").unwrap();

        let bin = tempfile::tempdir().unwrap();
        // First run succeeds and writes a complete valid PDF (header + %%EOF).
        schreibe_fake_binary(
            bin.path(),
            "tectonic",
            "#!/bin/sh\n\
             if [ \"$1\" = \"--version\" ]; then echo \"Tectonic 0.15.0\"; exit 0; fi\n\
             outdir=\"$2\"\n\
             printf '%%PDF-1.4\\nOK-V1\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
             exit 0\n",
        );
        let opt = KompilierOptionen::default();
        let ok = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert!(ok.ok);
        assert!(!ok.pdf_veraltet);
        let gueltig_bytes = std::fs::read(ok.pdf_pfad.unwrap()).unwrap();
        assert!(gueltig_bytes.starts_with(b"%PDF-"));
        assert!(gueltig_bytes.windows(5).any(|w| w == b"%%EOF"));

        // Second run fails and writes a truncated PDF that still starts with `%PDF-1.4` (no `%%EOF`);
        // runner must restore the previous valid PDF atomically.
        schreibe_fake_binary(
            bin.path(),
            "tectonic",
            "#!/bin/sh\n\
             outdir=\"$2\"\n\
             printf '%%PDF-1.4\\nabgeschnitten ohne eof\\n' > \"$outdir/main.pdf\"\n\
             echo 'error: main.tex:12: Undefined control sequence.' >&2\n\
             exit 1\n",
        );
        let err_trunc = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(err_trunc.status, KompilierStatus::Fehler);
        assert!(!err_trunc.ok);
        assert!(err_trunc.pdf_veraltet);
        assert_eq!(err_trunc.fehler_anzahl, 1);
        assert_eq!(err_trunc.meldungen[0].datei.as_deref(), Some("main.tex"));
        assert_eq!(err_trunc.meldungen[0].zeile, Some(12));
        let restored = std::fs::read(err_trunc.pdf_pfad.unwrap()).unwrap();
        assert_eq!(restored, gueltig_bytes);

        // Third run fails with exit 1 after writing an error PDF that even ends with `%%EOF`;
        // runner must still restore `main.ok.pdf` instead of leaving the failed run's PDF behind.
        schreibe_fake_binary(
            bin.path(),
            "tectonic",
            "#!/bin/sh\n\
             outdir=\"$2\"\n\
             printf '%%PDF-1.4\\nFEHLER-PDF\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
             echo 'error: main.tex:15: Missing $ inserted.' >&2\n\
             exit 1\n",
        );
        let err_pdf = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(err_pdf.status, KompilierStatus::Fehler);
        assert!(err_pdf.pdf_veraltet);
        let restored2 = std::fs::read(err_pdf.pdf_pfad.unwrap()).unwrap();
        assert_eq!(restored2, gueltig_bytes);
    }

    #[test]
    fn valid_pdf_check_requires_header_and_eof_marker() {
        let dir = tempfile::tempdir().unwrap();
        let gut = dir.path().join("gut.pdf");
        let abgeschnitten = dir.path().join("trunc.pdf");
        let muell = dir.path().join("muell.pdf");
        std::fs::write(&gut, b"%PDF-1.5\n1 0 obj\nendobj\n%%EOF\n").unwrap();
        std::fs::write(&abgeschnitten, b"%PDF-1.5\n1 0 obj\n").unwrap();
        std::fs::write(&muell, b"not a pdf %%EOF").unwrap();

        assert!(ist_gueltiges_pdf(&gut));
        assert!(!ist_gueltiges_pdf(&abgeschnitten));
        assert!(!ist_gueltiges_pdf(&muell));
        assert!(!ist_gueltiges_pdf(&dir.path().join("fehlt.pdf")));
    }

    #[cfg(unix)]
    #[test]
    fn stale_log_is_not_reused_on_timeout_or_early_crash_and_no_version_probe_is_spawned() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("stale-log");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(projekt.join("main.tex"), "\\documentclass{article}\n").unwrap();

        let bin = tempfile::tempdir().unwrap();
        let version_marker = tmp.path().join("version-called");
        // Fake compiler fails hard if `--version` is invoked during a build.
        schreibe_fake_binary(
            bin.path(),
            "tectonic",
            &format!(
                "#!/bin/sh\n\
                 if [ \"$1\" = \"--version\" ]; then echo called > \"{}\"; exit 99; fi\n\
                 outdir=\"$2\"\n\
                 printf 'LaTeX Warning: Old warning on input line 9.\\n! Old error.\\nl.4 \\\\bad\\n' > \"$outdir/main.log\"\n\
                 printf '%%PDF-1.4\\nOK\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
                 exit 0\n",
                version_marker.display()
            ),
        );
        let opt = KompilierOptionen::default();
        let erst = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert!(erst.ok);
        assert!(
            !version_marker.exists(),
            "--version must not be probed on compile"
        );
        assert!(erst.build_ordner.join("main.log").is_file());

        // Second run fails immediately without writing a new `.log`; stale log must not appear.
        schreibe_fake_binary(bin.path(), "tectonic", "#!/bin/sh\nexit 1\n");
        let crash = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(crash.status, KompilierStatus::Fehler);
        assert!(crash.roh_log.is_empty(), "{:?}", crash.roh_log);
        assert_eq!(crash.fehler_anzahl, 1, "{:?}", crash.meldungen);
        assert_eq!(crash.meldungen.len(), 1, "{:?}", crash.meldungen);
        assert_eq!(crash.meldungen[0].schwere, LogSchwere::Fehler);
        assert!(
            !crash.meldungen[0].text.contains("Old error")
                && !crash.meldungen[0].text.contains("Old warning")
                && !crash.meldungen[0].text.contains("\\bad"),
            "{:?}",
            crash.meldungen
        );
        assert!(
            crash.meldungen[0].text.contains("Exit-Code 1"),
            "{:?}",
            crash.meldungen
        );

        // Recreate a stale `.log`, then run a hanging build that times out; stale log must not appear.
        std::fs::write(
            erst.build_ordner.join("main.log"),
            "! Stale error.\nl.7 \\foo\n",
        )
        .unwrap();
        schreibe_fake_binary(bin.path(), "tectonic", "#!/bin/sh\nsleep 5\n");
        let timeout_opt = KompilierOptionen {
            timeout: Duration::from_millis(100),
            ..Default::default()
        };
        let timeout = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &timeout_opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(timeout.status, KompilierStatus::Zeitueberschreitung);
        assert!(timeout.meldungen.is_empty(), "{:?}", timeout.meldungen);
        assert!(timeout.roh_log.is_empty(), "{:?}", timeout.roh_log);
    }

    #[cfg(unix)]
    #[test]
    fn timeout_and_cancellation_stop_hanging_compiler() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("hang");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(projekt.join("main.tex"), "\\documentclass{article}\n").unwrap();

        let bin = tempfile::tempdir().unwrap();
        schreibe_fake_binary(
            bin.path(),
            "tectonic",
            "#!/bin/sh\n\
             if [ \"$1\" = \"--version\" ]; then echo \"Tectonic 0.15.0\"; exit 0; fi\n\
             sleep 5\n",
        );

        let timeout_opt = KompilierOptionen {
            timeout: Duration::from_millis(120),
            ..Default::default()
        };
        let t_erg = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &timeout_opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(t_erg.status, KompilierStatus::Zeitueberschreitung);
        assert!(!t_erg.ok);
        assert!(
            t_erg.dauer_ms < 2_000,
            "timeout hung: {} ms",
            t_erg.dauer_ms
        );

        let flag = Arc::new(AtomicBool::new(false));
        let flag_bg = Arc::clone(&flag);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            flag_bg.store(true, Ordering::Relaxed);
        });
        let cancel_opt = KompilierOptionen {
            timeout: Duration::from_secs(5),
            abbruch: Some(flag),
            ..Default::default()
        };
        let c_erg = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &cancel_opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(c_erg.status, KompilierStatus::Abgebrochen);
        assert!(!c_erg.ok);
    }

    #[cfg(unix)]
    #[test]
    fn failed_pdflatex_and_latexmk_always_emit_at_least_one_error_message() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("fehler-fallback");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(projekt.join("broken.tex"), "\\documentclass{article}\n").unwrap();

        let bin = tempfile::tempdir().unwrap();
        // Classic pdflatex failure (no -file-line-error prefix) with `! Undefined control sequence.`
        schreibe_fake_binary(
            bin.path(),
            "pdflatex",
            "#!/bin/sh\n\
             outdir=\"\"\n\
             for a in \"$@\"; do\n\
               case \"$a\" in -output-directory=*) outdir=\"${a#-output-directory=}\";; esac\n\
             done\n\
             printf '(./broken.tex\\n! Undefined control sequence.\\nl.5 \\\\unbekannterBefehl{x}\\n' > \"$outdir/broken.log\"\n\
             exit 1\n",
        );
        let opt_pdf = KompilierOptionen {
            compiler: Some(CompilerArt::Pdflatex),
            ..Default::default()
        };
        let erg_pdf = kompilieren_mit_env(
            &vault,
            &projekt,
            "broken.tex",
            &opt_pdf,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_pdf.status, KompilierStatus::Fehler);
        assert!(!erg_pdf.ok);
        assert_eq!(erg_pdf.fehler_anzahl, 1);
        assert_eq!(erg_pdf.meldungen[0].datei.as_deref(), Some("broken.tex"));
        assert_eq!(erg_pdf.meldungen[0].zeile, Some(5));
        assert_eq!(erg_pdf.meldungen[0].text, "Undefined control sequence.");

        // Unrecognized non-zero latexmk failure still produces a fallback error (never 0 Fehler).
        schreibe_fake_binary(
            bin.path(),
            "latexmk",
            "#!/bin/sh\n\
             echo \"Running 'pdflatex -interaction=nonstopmode -halt-on-error -file-line-error broken.tex'\"\n\
             echo \"Latexmk: Examining log\"\n\
             echo \"pdflatex: Command for 'pdflatex' gave return code 1\" >&2\n\
             exit 12\n",
        );
        let opt_lmk = KompilierOptionen {
            compiler: Some(CompilerArt::Latexmk),
            ..Default::default()
        };
        let erg_lmk = kompilieren_mit_env(
            &vault,
            &projekt,
            "broken.tex",
            &opt_lmk,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_lmk.status, KompilierStatus::Fehler);
        assert_eq!(erg_lmk.fehler_anzahl, 1);
        assert_eq!(erg_lmk.meldungen[0].schwere, LogSchwere::Fehler);
        assert!(
            erg_lmk.meldungen[0].text.contains("return code 1"),
            "{:?}",
            erg_lmk.meldungen
        );

        // Exit 0 without a valid PDF also produces a fallback error instead of 0 Fehler.
        schreibe_fake_binary(bin.path(), "pdflatex", "#!/bin/sh\nexit 0\n");
        let erg_ohne_pdf = kompilieren_mit_env(
            &vault,
            &projekt,
            "broken.tex",
            &opt_pdf,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_ohne_pdf.status, KompilierStatus::Fehler);
        assert_eq!(erg_ohne_pdf.fehler_anzahl, 1);
        assert!(
            erg_ohne_pdf.meldungen[0].text.contains("keine gültige PDF"),
            "{:?}",
            erg_ohne_pdf.meldungen
        );
    }

    #[test]
    fn fallback_skips_pdflatex_log_header_and_infwarerr_and_reads_from_bottom() {
        let header_with_error = "\
This is pdfTeX, Version 3.141592653-2.6-1.40.28 (TeX Live 2025/Debian) (preloaded format=pdflatex 2025.12.1)
entering extended mode
 file:line:error style messages enabled.
 %&-line parsing enabled.
Package: infwarerr 2019/12/03 v1.5 Providing info/warning/error messages (HO)
No pages of output.
Transcript written on broken.log.
";
        assert_eq!(
            fallback_fehler_text(header_with_error, Some(1), false),
            "No pages of output."
        );

        let header_only = "\
This is pdfTeX, Version 3.141592653-2.6-1.40.28 (TeX Live 2025/Debian) (preloaded format=pdflatex 2025.12.1)
entering extended mode
 file:line:error style messages enabled.
 %&-line parsing enabled.
Package: infwarerr 2019/12/03 v1.5 Providing info/warning/error messages (HO)
";
        assert_eq!(
            fallback_fehler_text(header_only, Some(1), false),
            "Kompilieren fehlgeschlagen (Exit-Code 1)."
        );

        let two_errors = "\
 file:line:error style messages enabled.
pdflatex: earlier error detail
==> Fatal error occurred, no output PDF file produced!
";
        assert_eq!(
            fallback_fehler_text(two_errors, Some(1), false),
            "==> Fatal error occurred, no output PDF file produced!"
        );
    }

    #[cfg(unix)]
    #[test]
    fn latexmk_retries_without_fdb_cache_and_reports_real_error_instead_of_boilerplate() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("broken-retry");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(
            projekt.join("broken.tex"),
            "\\documentclass{article}\n\\begin{document}\nHallo\n\\unbekannterBefehl{x}\n\\end{document}\n",
        )
        .unwrap();

        let id = projekt_id(&projekt);
        let build = build_ordner(&vault, &id).unwrap();
        std::fs::create_dir_all(&build).unwrap();
        // Simulate a cached failure left behind by an earlier latexmk invocation.
        std::fs::write(build.join("broken.fdb_latexmk"), "stale failure cache\n").unwrap();

        let bin = tempfile::tempdir().unwrap();
        schreibe_fake_binary(
            bin.path(),
            "latexmk",
            "#!/bin/sh\n\
             outdir=\"\"\n\
             for a in \"$@\"; do\n\
               case \"$a\" in -outdir=*) outdir=\"${a#-outdir=}\";; esac\n\
             done\n\
             if [ -f \"$outdir/broken.fdb_latexmk\" ]; then\n\
               echo \"Latexmk: Nothing to do for 'broken.tex'.\"\n\
               echo \"Collected error summary (may duplicate other messages):\"\n\
               echo \"  pdflatex: gave an error in previous invocation of latexmk.\"\n\
               printf 'Latexmk: Sometimes, the -f option can be used to get latexmk\\n  to try to force complete processing.\\n  But normally, you will need to correct the file(s) that caused the\\n  error, and then rerun latexmk.\\n  In some cases, it is best to clean out generated files before rerunning\\n  latexmk after you'\\''ve corrected the files.\\n' >&2\n\
               exit 12\n\
             fi\n\
             printf './broken.tex:4: Undefined control sequence.\\nl.4 \\\\unbekannterBefehl\\n                      {x}\\n./broken.tex:4:  ==> Fatal error occurred, no output PDF file produced!\\n' > \"$outdir/broken.log\"\n\
             printf './broken.tex:4: Undefined control sequence.\\nl.4 \\\\unbekannterBefehl\\n                      {x}\\n' \n\
             printf 'Latexmk: Sometimes, the -f option can be used to get latexmk\\n  to try to force complete processing.\\n  But normally, you will need to correct the file(s) that caused the\\n  error, and then rerun latexmk.\\n' >&2\n\
             exit 12\n",
        );

        let opt = KompilierOptionen {
            compiler: Some(CompilerArt::Latexmk),
            ..Default::default()
        };
        let erg = kompilieren_mit_env(
            &vault,
            &projekt,
            "broken.tex",
            &opt,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg.status, KompilierStatus::Fehler);
        assert!(
            erg.meldungen.iter().any(|m| m.schwere == LogSchwere::Fehler
                && m.datei.as_deref() == Some("broken.tex")
                && m.zeile == Some(4)
                && m.text == "Undefined control sequence."),
            "{:?}",
            erg.meldungen
        );
        assert!(
            !erg.meldungen
                .iter()
                .any(|m| m.text.contains("error, and then rerun latexmk")),
            "{:?}",
            erg.meldungen
        );
    }

    #[cfg(unix)]
    #[test]
    fn tex_runs_and_latexmk_retry_enforce_norc_and_paranoid_file_access() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("sec-env");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(projekt.join("main.tex"), "\\documentclass{article}\n").unwrap();

        let id = projekt_id(&projekt);
        let build = build_ordner(&vault, &id).unwrap();
        std::fs::create_dir_all(&build).unwrap();
        let log_datei = tmp.path().join("calls.log");
        let bin = tempfile::tempdir().unwrap();
        let fake_skript = format!(
            "#!/bin/sh\n\
             printf '%s|%s|%s|%s\\n' \"$(basename \"$0\")\" \"$openin_any\" \"$openout_any\" \"$*\" >> \"{}\"\n\
             outdir=\"\"\n\
             for a in \"$@\"; do\n\
               case \"$a\" in\n\
                 -outdir=*) outdir=\"${{a#-outdir=}}\";;\n\
                 -output-directory=*) outdir=\"${{a#-output-directory=}}\";;\n\
               esac\n\
             done\n\
             if [ \"$(basename \"$0\")\" = \"latexmk\" ] && [ -f \"$outdir/main.fdb_latexmk\" ]; then\n\
               echo \"pdflatex: gave an error in previous invocation of latexmk.\"\n\
               exit 12\n\
             fi\n\
             printf '%%PDF-1.4\\nOK\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
             exit 0\n",
            log_datei.display()
        );
        schreibe_fake_binary(bin.path(), "latexmk", &fake_skript);
        schreibe_fake_binary(bin.path(), "pdflatex", &fake_skript);
        std::fs::write(build.join("main.fdb_latexmk"), "stale\n").unwrap();

        let erg_lmk = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &KompilierOptionen {
                compiler: Some(CompilerArt::Latexmk),
                ..Default::default()
            },
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert!(erg_lmk.ok);

        let erg_pdf = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &KompilierOptionen {
                compiler: Some(CompilerArt::Pdflatex),
                ..Default::default()
            },
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert!(erg_pdf.ok);

        let calls = std::fs::read_to_string(&log_datei).unwrap();
        let zeilen: Vec<&str> = calls.lines().collect();
        // 2 latexmk calls (initial + retry after dropping .fdb_latexmk) + 1 pdflatex call.
        assert_eq!(zeilen.len(), 3, "{calls}");
        assert!(zeilen[0].starts_with("latexmk|p|p|-norc "), "{}", zeilen[0]);
        assert!(zeilen[1].starts_with("latexmk|p|p|-norc "), "{}", zeilen[1]);
        assert!(zeilen[2].starts_with("pdflatex|p|p|"), "{}", zeilen[2]);
    }

    #[test]
    fn fallback_skips_latexmk_sometimes_rerun_boilerplate() {
        let stderr_block = "\
Collected error summary (may duplicate other messages):
  pdflatex: gave an error in previous invocation of latexmk.
Latexmk: Sometimes, the -f option can be used to get latexmk
  to try to force complete processing.
  But normally, you will need to correct the file(s) that caused the
  error, and then rerun latexmk.
  In some cases, it is best to clean out generated files before rerunning
  latexmk after you've corrected the files.
";
        assert_eq!(
            fallback_fehler_text(stderr_block, Some(12), false),
            "pdflatex: gave an error in previous invocation of latexmk."
        );

        let boilerplate_only = "\
Latexmk: Sometimes, the -f option can be used to get latexmk
  to try to force complete processing.
  But normally, you will need to correct the file(s) that caused the
  error, and then rerun latexmk.
  In some cases, it is best to clean out generated files before rerunning
  latexmk after you've corrected the files.
";
        assert_eq!(
            fallback_fehler_text(boilerplate_only, Some(12), false),
            "Kompilieren fehlgeschlagen (Exit-Code 12)."
        );

        assert_eq!(
            fallback_fehler_text("error, and then rerun latexmk.\n", Some(12), false),
            "Kompilieren fehlgeschlagen (Exit-Code 12)."
        );
    }

    #[test]
    fn synctex_cli_parsers_and_fallback_handle_empty_bom_crlf_and_utf8() {
        assert!(parse_synctex_view_ausgabe("").is_none());
        assert!(parse_synctex_edit_ausgabe("").is_none());

        let view = "\u{FEFF}SyncTeX result begin\r\nPage:2\r\nh:72.0\r\nv:120.0\r\nW:200.0\r\nH:12.0\r\nSyncTeX result end\r\n";
        let stelle = parse_synctex_view_ausgabe(view).unwrap();
        assert_eq!(stelle.seite, 2);
        assert!((stelle.y - 108.0).abs() < 1e-6);

        let edit = "\u{FEFF}SyncTeX result begin\r\nInput:kapitel/übung_α_🧪.tex\r\nLine:14\r\nSyncTeX result end\r\n";
        let quelle = parse_synctex_edit_ausgabe(edit).unwrap();
        assert_eq!(quelle.datei, "kapitel/übung_α_🧪.tex");
        assert_eq!(quelle.zeile, 14);

        // Long multi-byte UTF-8 error line must truncate cleanly on char boundary.
        let lang = format!("error: {}", "α🧪".repeat(200));
        let kurz = fallback_fehler_text(&lang, Some(1), false);
        assert!(kurz.ends_with('…'));
        assert_eq!(kurz.chars().count(), 241);
    }

    #[test]
    fn failed_run_without_backup_removes_pdf_and_invalidates_cache() {
        let dir = tempfile::tempdir().unwrap();
        let pdf_ziel = dir.path().join("main.pdf");
        let pdf_sicherung = dir.path().join("main.ok.pdf");
        std::fs::write(&pdf_ziel, b"%PDF-1.4\ntruncated").unwrap();
        assert_eq!(
            crate::datei_cache::lies_bytes_pfad(&pdf_ziel).unwrap(),
            b"%PDF-1.4\ntruncated"
        );
        assert!(crate::datei_cache::global_enthaelt(&pdf_ziel));

        assert_eq!(
            letztes_gueltiges_pdf(&pdf_ziel, &pdf_sicherung, true),
            (None, false)
        );
        assert!(!pdf_ziel.exists());
        assert!(!crate::datei_cache::global_enthaelt(&pdf_ziel));

        // Second call with missing target tolerates NotFound cleanly.
        assert_eq!(
            letztes_gueltiges_pdf(&pdf_ziel, &pdf_sicherung, true),
            (None, false)
        );
    }

    #[test]
    fn fallback_skips_miktex_update_banners_and_prioritizes_real_errors() {
        let de_mit_fehler = "\
latexmk: The script engine could not be found.
latexmk: major issue: Bis jetzt haben Sie noch nicht nach MiKTeX-Updates gesucht.
";
        assert_eq!(
            fallback_fehler_text(de_mit_fehler, Some(1), false),
            "latexmk: The script engine could not be found."
        );

        let en_mit_fehler = "\
This is pdfTeX, Version 3.141592653-2.6-1.40.25 (MiKTeX 24.1)
No pages of output.
pdflatex: major issue: So far, you have not checked for MiKTeX updates.
";
        assert_eq!(
            fallback_fehler_text(en_mit_fehler, Some(1), false),
            "No pages of output."
        );

        for banner in [
            "latexmk: major issue: Bis jetzt haben Sie noch nicht nach MiKTeX-Updates gesucht.",
            "pdflatex: major issue: So far, you have not checked for MiKTeX updates.",
            "xelatex: major issue: You have not checked for MiKTeX updates in a while.",
            "lualatex: major issue: Sie haben schon lange nicht mehr nach MiKTeX-Updates gesucht.",
            "miktex: major issue: So far, no MiKTeX administrator has checked for updates.",
        ] {
            let text = fallback_fehler_text(banner, Some(1), false);
            assert!(
                text.contains("MiKTeX-Hinweis") && text.contains("Exit-Code 1"),
                "unexpected fallback for `{banner}`: {text}"
            );
            assert!(
                !text.contains("major issue"),
                "raw MiKTeX banner leaked for `{banner}`: {text}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn miktex_update_banner_handling_for_pdf_produced_vs_failed_and_real_errors() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let projekt = tmp.path().join("notizen").join("miktex-win");
        std::fs::create_dir_all(&projekt).unwrap();
        std::fs::write(
            projekt.join("main.tex"),
            "\\documentclass{article}\n\\begin{document}Hallo\\end{document}\n",
        )
        .unwrap();

        let bin = tempfile::tempdir().unwrap();

        // 1. Fresh valid PDF + normal log + German MiKTeX update banner + non-zero exit -> Ok with warning hint.
        schreibe_fake_binary(
            bin.path(),
            "latexmk",
            "#!/bin/sh\n\
             outdir=\"\"\n\
             for a in \"$@\"; do\n\
               case \"$a\" in -outdir=*) outdir=\"${a#-outdir=}\";; esac\n\
             done\n\
             printf '%%PDF-1.4\\nOK-MIKTEX-V1\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
             printf 'This is pdfTeX, Version 3.141592653-2.6-1.40.25 (MiKTeX 24.1)\\nOutput written on main.pdf (1 page, 42 bytes).\\nTranscript written on main.log.\\n' > \"$outdir/main.log\"\n\
             echo 'latexmk: major issue: Bis jetzt haben Sie noch nicht nach MiKTeX-Updates gesucht.' >&2\n\
             exit 1\n",
        );
        let opt_lmk = KompilierOptionen {
            compiler: Some(CompilerArt::Latexmk),
            ..Default::default()
        };
        let erg_ok_de = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt_lmk,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_ok_de.status, KompilierStatus::Ok, "{erg_ok_de:?}");
        assert!(erg_ok_de.ok);
        assert!(!erg_ok_de.pdf_veraltet);
        assert!(erg_ok_de.pdf_pfad.is_some());
        assert_eq!(erg_ok_de.fehler_anzahl, 0);
        assert_eq!(erg_ok_de.warnung_anzahl, 1);
        assert!(erg_ok_de
            .hinweis
            .as_deref()
            .is_some_and(|h| h.contains("MiKTeX-Hinweis")));
        assert!(erg_ok_de
            .meldungen
            .iter()
            .any(|m| m.schwere == LogSchwere::Warnung && m.text.contains("MiKTeX-Hinweis")));

        // 2. Exit 0 + fresh valid PDF + English MiKTeX banner -> Ok with warning hint.
        schreibe_fake_binary(
            bin.path(),
            "pdflatex",
            "#!/bin/sh\n\
             outdir=\"\"\n\
             for a in \"$@\"; do\n\
               case \"$a\" in -output-directory=*) outdir=\"${a#-output-directory=}\";; esac\n\
             done\n\
             printf '%%PDF-1.4\\nOK-MIKTEX-V2\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
             echo 'pdflatex: major issue: So far, you have not checked for MiKTeX updates.' >&2\n\
             exit 0\n",
        );
        let opt_pdf = KompilierOptionen {
            compiler: Some(CompilerArt::Pdflatex),
            ..Default::default()
        };
        let erg_ok_en = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt_pdf,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_ok_en.status, KompilierStatus::Ok, "{erg_ok_en:?}");
        assert!(erg_ok_en.ok);
        assert_eq!(erg_ok_en.fehler_anzahl, 0);
        assert_eq!(erg_ok_en.warnung_anzahl, 1);
        assert!(erg_ok_en
            .hinweis
            .as_deref()
            .is_some_and(|h| h.contains("MiKTeX-Hinweis")));

        // 3. Stale PDF from previous run exists, new run fails WITHOUT creating a PDF and prints only MiKTeX banner -> MUST fail.
        schreibe_fake_binary(
            bin.path(),
            "latexmk",
            "#!/bin/sh\n\
             echo 'latexmk: major issue: Bis jetzt haben Sie noch nicht nach MiKTeX-Updates gesucht.' >&2\n\
             exit 1\n",
        );
        let erg_ohne_pdf = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt_lmk,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_ohne_pdf.status, KompilierStatus::Fehler);
        assert!(!erg_ohne_pdf.ok);
        assert!(erg_ohne_pdf.pdf_veraltet);
        assert_eq!(erg_ohne_pdf.fehler_anzahl, 1);
        assert!(
            erg_ohne_pdf.meldungen[0].text.contains("MiKTeX-Hinweis"),
            "{:?}",
            erg_ohne_pdf.meldungen
        );
        assert!(
            !erg_ohne_pdf.meldungen[0].text.contains("major issue"),
            "{:?}",
            erg_ohne_pdf.meldungen
        );

        // 4. Real TeX error in `.log` + MiKTeX banner on stderr -> real TeX error prioritized, no banner override.
        schreibe_fake_binary(
            bin.path(),
            "latexmk",
            "#!/bin/sh\n\
             outdir=\"\"\n\
             for a in \"$@\"; do\n\
               case \"$a\" in -outdir=*) outdir=\"${a#-outdir=}\";; esac\n\
             done\n\
             printf '(./main.tex\\n! Undefined control sequence.\\nl.5 \\\\kaputt\\n' > \"$outdir/main.log\"\n\
             echo 'latexmk: major issue: Bis jetzt haben Sie noch nicht nach MiKTeX-Updates gesucht.' >&2\n\
             exit 12\n",
        );
        let erg_echter_fehler = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt_lmk,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_echter_fehler.status, KompilierStatus::Fehler);
        assert!(!erg_echter_fehler.ok);
        assert_eq!(erg_echter_fehler.fehler_anzahl, 1);
        assert_eq!(erg_echter_fehler.meldungen[0].zeile, Some(5));
        assert_eq!(
            erg_echter_fehler.meldungen[0].text,
            "Undefined control sequence."
        );
        assert!(!erg_echter_fehler
            .meldungen
            .iter()
            .any(|m| m.text.contains("MiKTeX")));

        // 5. Real TeX error even when an error PDF with `%%EOF` was written + English MiKTeX banner -> MUST still fail.
        schreibe_fake_binary(
            bin.path(),
            "pdflatex",
            "#!/bin/sh\n\
             outdir=\"\"\n\
             for a in \"$@\"; do\n\
               case \"$a\" in -output-directory=*) outdir=\"${a#-output-directory=}\";; esac\n\
             done\n\
             printf '%%PDF-1.4\\nFEHLER-PDF\\n%%%%EOF\\n' > \"$outdir/main.pdf\"\n\
             printf './main.tex:8: Missing $ inserted.\\n' > \"$outdir/main.log\"\n\
             echo 'pdflatex: major issue: So far, you have not checked for MiKTeX updates.' >&2\n\
             exit 1\n",
        );
        let erg_fehler_mit_pdf = kompilieren_mit_env(
            &vault,
            &projekt,
            "main.tex",
            &opt_pdf,
            Some(bin.path().as_os_str()),
        )
        .unwrap();
        assert_eq!(erg_fehler_mit_pdf.status, KompilierStatus::Fehler);
        assert!(!erg_fehler_mit_pdf.ok);
        assert!(erg_fehler_mit_pdf.pdf_veraltet);
        assert_eq!(erg_fehler_mit_pdf.fehler_anzahl, 1);
        assert_eq!(erg_fehler_mit_pdf.meldungen[0].text, "Missing $ inserted.");
    }

    #[test]
    fn ohne_verbatim_strips_windows_verbatim_and_unc_prefixes_only() {
        assert_eq!(
            ohne_verbatim(Path::new(r"\\?\C:\Users\demo\projekt")),
            PathBuf::from(r"C:\Users\demo\projekt")
        );
        assert_eq!(
            ohne_verbatim(Path::new(r"\\?\UNC\server\share\projekt")),
            PathBuf::from(r"\\server\share\projekt")
        );
        assert_eq!(
            ohne_verbatim(Path::new(r"C:\Users\demo\projekt")),
            PathBuf::from(r"C:\Users\demo\projekt")
        );
        assert_eq!(
            ohne_verbatim(Path::new(r"\\server\share\projekt")),
            PathBuf::from(r"\\server\share\projekt")
        );
        assert_eq!(
            ohne_verbatim(Path::new("/home/demo/projekt")),
            PathBuf::from("/home/demo/projekt")
        );
    }

    #[test]
    fn compiler_argumente_strips_windows_verbatim_prefix_from_build_dir() {
        let verbatim_lokal =
            Path::new(r"\\?\C:\Users\demo\vault\.lern\tex-build\proj-1234567890ab");
        let erwartet_lokal = r"C:\Users\demo\vault\.lern\tex-build\proj-1234567890ab";

        let tec = compiler_argumente(CompilerArt::Tectonic, verbatim_lokal, "main.tex");
        assert!(tec.contains(&erwartet_lokal.to_string()), "{tec:?}");
        assert!(!tec.iter().any(|a| a.contains(r"\\?\")), "{tec:?}");

        let lmk = compiler_argumente(CompilerArt::Latexmk, verbatim_lokal, "main.tex");
        assert!(
            lmk.contains(&format!("-outdir={erwartet_lokal}")),
            "{lmk:?}"
        );
        assert!(!lmk.iter().any(|a| a.contains(r"\\?\")), "{lmk:?}");

        let pdf = compiler_argumente(CompilerArt::Pdflatex, verbatim_lokal, "main.tex");
        assert!(
            pdf.contains(&format!("-output-directory={erwartet_lokal}")),
            "{pdf:?}"
        );
        assert!(!pdf.iter().any(|a| a.contains(r"\\?\")), "{pdf:?}");

        let verbatim_unc =
            Path::new(r"\\?\UNC\filesrv\share\vault\.lern\tex-build\proj-1234567890ab");
        let erwartet_unc = r"\\filesrv\share\vault\.lern\tex-build\proj-1234567890ab";

        let lmk_unc = compiler_argumente(CompilerArt::Latexmk, verbatim_unc, "main.tex");
        assert!(
            lmk_unc.contains(&format!("-outdir={erwartet_unc}")),
            "{lmk_unc:?}"
        );
        assert!(!lmk_unc.iter().any(|a| a.contains(r"\\?\")), "{lmk_unc:?}");
    }
}
