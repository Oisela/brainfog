//! Pure-Rust LaTeX core (0.9, L1/L2): SyncTeX parser (`.synctex` and `.synctex.gz`),
//! built-in starter templates, outline extraction, compiler log parsing, isolated
//! compiler runner (Tectonic / `latexmk` / `pdflatex`), and vault-safe project management.

pub mod compiler;
pub mod gliederung;
pub mod plots;
pub mod projekt;
pub mod synctex;
pub mod vorlagen;

pub use compiler::{
    build_ordner, compiler_argumente, compiler_status, kompilieren, projekt_id, pruefe_hauptdatei,
    synctex_datei, synctex_rueckwaerts, synctex_vorwaerts, CompilerArt, CompilerInfo,
    CompilerStatus, KompilierErgebnis, KompilierOptionen, KompilierStatus, KEIN_COMPILER_MELDUNG,
    STANDARD_TIMEOUT,
};
pub use gliederung::{gliederung, log_parsen, Abschnitt, LogMeldung, LogSchwere};
pub use plots::{
    daten_vorschau, formatiere_din1333_kern, formatiere_din1333_siunitx, generiere_werte_tex,
    plot_ausfuehren, plot_datei_lesen, plot_spec_speichern, provenance_lesen, python_runtime_pfad,
    python_runtime_status, schreibe_werte_tex, sha256_hex, validiere_plot_spec, AbgeleiteteSpalte,
    AusgeschlossenerPunkt, DatenVorschau, FitModell, GenerierterWert, ImportBericht,
    ImportOptionen, PlotAusfuehrungErgebnis, PlotProvenance, PlotSerie, PlotSpalten, PlotSpec,
    PlotTemplate, ProblemZelle, PruefSiegel, PythonRuntimeStatus, SpaltenStatistik,
    TypBUnsicherheit, UnsicherheitEintrag, VorlaeuferFit, PLOT_RUNNER_VERSION,
    PLOT_STANDARD_TIMEOUT, UV_PYTHON_LOCKFILE,
};
pub use projekt::{
    pdf_exportieren, pfad_sicher_im_vault, projekt_anlegen, projekt_aufloesen, projekt_laden,
    vorschau_pdf, LatexProjekt, PdfExportErgebnis,
};
pub use synctex::{PdfStelle, QuellStelle, SyncTex};
pub use vorlagen::{alle as alle_vorlagen, erzeugen as vorlage_erzeugen, Vorlage, VorlageArt};

/// Normalizes a TeX/SyncTeX path to forward slashes without leading `./` segments.
pub(crate) fn normiere_relativ_pfad(pfad: &str) -> String {
    let norm = pfad
        .trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
        .replace('\\', "/");
    let mut cur = norm.as_str();
    while let Some(rest) = cur.strip_prefix("./") {
        cur = rest;
    }
    cur.to_string()
}
