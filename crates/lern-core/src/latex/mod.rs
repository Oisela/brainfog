//! Pure-Rust LaTeX core (0.9, L1): SyncTeX parser (`.synctex` and `.synctex.gz`),
//! built-in starter templates, outline extraction, and compiler log parsing.

pub mod gliederung;
pub mod synctex;
pub mod vorlagen;

pub use gliederung::{gliederung, log_parsen, Abschnitt, LogMeldung, LogSchwere};
pub use synctex::{PdfStelle, QuellStelle, SyncTex};
pub use vorlagen::{alle as alle_vorlagen, erzeugen as vorlage_erzeugen, Vorlage, VorlageArt};
