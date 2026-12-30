//! Structured 2-way feedback threads, sanitized A/B/C preview snippets,
//! crash-safe idempotent offline reply queue, redacted auto-context,
//! and strict anti-nag badge rules (#2745, FB-DEV-1).
//!
//! Backward-compatible with existing `eingang/feedback/<id>-<slug>.md` files:
//! thread entries are stored atomically in `eingang/feedback/threads/<id>.json`
//! (synced with the vault) while pending offline replies live device-locally in
//! `.lern/feedback-antwort-queue.json`. Legacy `antwort`/`antwort_am` fields from
//! existing feedback Markdown files are surfaced as read-only `legacy-antwort` entries.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use chrono::{Local, SecondsFormat};
use serde::{Deserialize, Serialize};

use crate::absturz::redaktiere_mit_vault;
use crate::atomic::write_json;
use crate::error::{Error, Result};
use crate::feedback::{self, FeedbackEintrag, FeedbackStatus};
use crate::ideen::bereinige;
use crate::vault::LOCAL_DIR;
use crate::{Id, Vault};

/// Process-wide lock serializing read-modify-write operations on feedback threads and the offline queue.
static FEEDBACK_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn io_sperre() -> std::sync::MutexGuard<'static, ()> {
    FEEDBACK_IO_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// Maximum fixed-point passes for HTML/SVG/CSS sanitization before failing closed.
const SANITIZE_MAX_PASSES: usize = 32;

/// Folder inside the vault for synced thread sidecar JSON files.
const THREADS_ORDNER: &str = "eingang/feedback/threads";
/// Device-local crash-safe offline queue for outgoing user replies (never synced).
const QUEUE_DATEI: &str = "feedback-antwort-queue.json";

/// Minimum number of A/B/C preview variants per `vorschau` entry.
pub const VORSCHAU_VARIANTEN_MIN: usize = 2;
/// Maximum number of A/B/C preview variants per `vorschau` entry.
pub const VORSCHAU_VARIANTEN_MAX: usize = 3;
/// Hard byte limit per preview variant (HTML + CSS + SVG combined).
pub const VORSCHAU_SNIPPET_MAX_BYTES: usize = 16 * 1024;
/// Hard total byte limit across all variants in one `vorschau` entry.
pub const VORSCHAU_GESAMT_MAX_BYTES: usize = 40 * 1024;
/// Maximum 1-click options on a `rueckfrage` entry.
pub const OPTIONEN_MAX: usize = 8;
/// Maximum characters for free text / questions / status messages.
pub const TEXT_MAX_ZEICHEN: usize = 4000;
/// Maximum inspector trace lines attached to `AutoKontext`.
pub const TRACES_MAX: usize = 20;
/// Maximum characters per trace line in `AutoKontext`.
pub const TRACE_ZEILE_MAX_ZEICHEN: usize = 300;
/// Maximum characters for short labels (option, variant title, window size, view).
const KURZ_MAX_ZEICHEN: usize = 160;
const FEEDBACK_ID_MAX_LEN: usize = 128;

/// Sanitization report attached to every preview variant so callers and UI know
/// what was checked and whether unsafe patterns were stripped.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackSanitizationMeta.ts",
        rename = "FeedbackSanitizationMeta"
    )
)]
pub struct SanitizationMeta {
    pub bereinigt: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub entfernte_muster: Vec<String>,
    pub bytes_vorher: u32,
    pub bytes_nachher: u32,
    pub limit_bytes: u32,
}

/// Raw A/B/C preview variant input before size validation and sanitization.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackVorschauVarianteEingabe.ts",
        rename = "FeedbackVorschauVarianteEingabe"
    )
)]
pub struct VorschauVarianteEingabe {
    pub id: String,
    pub titel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub beschreibung: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub html: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub css: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub svg: Option<String>,
}

/// Validated and sanitized A/B/C preview variant (no scripts, no event handlers,
/// no external URLs, strictly within size limits).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackVorschauVariante.ts",
        rename = "FeedbackVorschauVariante"
    )
)]
pub struct VorschauVariante {
    pub id: String,
    pub titel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub beschreibung: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub html: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub css: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub svg: Option<String>,
    pub sanitization: SanitizationMeta,
}

/// Structured user reply actions in a 2-way feedback thread.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackNutzerAktion.ts",
        rename = "FeedbackNutzerAktion"
    )
)]
pub enum NutzerAktion {
    /// Approve proposal / variant as-is ("So bauen").
    SoBauen,
    /// Request changes ("Ändern").
    Aendern,
    /// Mark done or dismiss ("Erledigt-Verwerfen").
    ErledigtVerwerfen,
    /// Post-release acceptance: works ("Passt").
    AbnahmePasst,
    /// Post-release acceptance: still broken ("Noch kaputt").
    AbnahmeKaputt,
    /// Free-text reply or 1-click option answer.
    Freitext,
}

/// Raw context passed from the UI before strict redaction.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackAutoKontextEingabe.ts",
        rename = "FeedbackAutoKontextEingabe"
    )
)]
pub struct AutoKontextEingabe {
    pub ansicht: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub fenster: Option<String>,
    #[serde(default)]
    pub inspektor_traces: Vec<String>,
}

/// Strictly redacted diagnostic context automatically attached to feedback replies.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackAutoKontext.ts",
        rename = "FeedbackAutoKontext"
    )
)]
pub struct AutoKontext {
    pub app_version: String,
    pub ansicht: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub fenster: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inspektor_traces: Vec<String>,
    pub redaktiert: bool,
}

/// Kind of entry in a 2-way feedback thread.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackThreadEintragArt.ts",
        rename = "FeedbackThreadEintragArt"
    )
)]
pub enum ThreadEintragArt {
    /// Targeted clarification question with 1-click options (counts for badge when open).
    Rueckfrage,
    /// Ready A/B/C HTML/CSS/SVG preview cards (counts for badge when open).
    Vorschau,
    /// Post-release acceptance check: Passt / Noch kaputt (never nags badge).
    Abnahme,
    /// Routine status update (never nags badge).
    Status,
    /// Informational note (never nags badge).
    Info,
    /// Learner's reply.
    NutzerAntwort,
    /// Synthesized read-only entry from legacy Markdown frontmatter `antwort`/`antwort_am`.
    LegacyAntwort,
}

/// One entry in a 2-way feedback thread.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackThreadEintrag.ts",
        rename = "FeedbackThreadEintrag"
    )
)]
pub struct ThreadEintrag {
    pub id: String,
    pub art: ThreadEintragArt,
    pub erstellt: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub optionen: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub varianten: Vec<VorschauVariante>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub release_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub aktion: Option<NutzerAktion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ausgewaehlte_option: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub antwort_auf: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub auto_kontext: Option<AutoKontext>,
    /// True when this reply is currently buffered in the local offline queue.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ausstehend: bool,
}

/// Full view of a feedback item together with its 2-way thread and anti-nag counts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeedbackThread.ts"))]
pub struct FeedbackThread {
    pub feedback_id: String,
    pub titel: String,
    // Full body text of the learner's original feedback, when non-empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text: Option<String>,
    // Relative path to the attached screenshot under `eingang/feedback/` (e.g. `bilder/<id>.png`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub screenshot: Option<String>,
    pub status: FeedbackStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub erstellt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ansicht: Option<String>,
    pub eintraege: Vec<ThreadEintrag>,
    pub offene_rueckfragen: u32,
    pub offene_vorschauen: u32,
    pub benoetigt_aufmerksamkeit: bool,
}

/// Anti-nag badge summary across all feedback threads.
/// Hard rule: `gesamt` and `hat_hinweis` ONLY reflect unanswered `rueckfrage`
/// and ready A/B/C `vorschau` entries — NEVER routine status, info, or minor items.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeedbackBadgeStand.ts"))]
pub struct FeedbackBadgeStand {
    pub gesamt: u32,
    pub offene_rueckfragen: u32,
    pub offene_vorschauen: u32,
    pub hat_hinweis: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub thread_ids: Vec<String>,
    /// Informational count of queued offline replies; never affects `gesamt` or `hat_hinweis`.
    pub ausstehende_antworten: u32,
}

/// User reply input submitted from the UI or CLI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackNutzerAntwortEingabe.ts",
        rename = "FeedbackNutzerAntwortEingabe"
    )
)]
pub struct NutzerAntwortEingabe {
    pub feedback_id: String,
    /// Optional caller-supplied idempotency ID; generated as a ULID when omitted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub antwort_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub antwort_auf: Option<String>,
    pub aktion: NutzerAktion,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ausgewaehlte_option: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub freitext: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub auto_kontext: Option<AutoKontextEingabe>,
}

/// One queued offline reply stored atomically in `.lern/feedback-antwort-queue.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackQueueEintrag.ts",
        rename = "FeedbackQueueEintrag"
    )
)]
pub struct QueueEintrag {
    pub antwort_id: String,
    pub feedback_id: String,
    pub eintrag: ThreadEintrag,
    pub erstellt_am: String,
    pub versuche: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub letzter_fehler: Option<String>,
}

/// Summary returned by [`queue_flushen`].
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackQueueFlushErgebnis.ts",
        rename = "FeedbackQueueFlushErgebnis"
    )
)]
pub struct QueueFlushErgebnis {
    pub synchronisiert: u32,
    pub uebersprungen_duplikat: u32,
    pub fehlgeschlagen: u32,
    pub verbleibend: u32,
}

/// Result of submitting a user reply via [`antwort_absenden`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackThreadAntwortErgebnis.ts",
        rename = "FeedbackThreadAntwortErgebnis"
    )
)]
pub struct ThreadAntwortErgebnis {
    pub antwort_id: String,
    pub sofort_gespeichert: bool,
    pub in_warteschlange: bool,
    pub eintrag: ThreadEintrag,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ThreadDatei {
    schema: u32,
    feedback_id: String,
    eintraege: Vec<ThreadEintrag>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct QueueDatei {
    schema: u32,
    eintraege: Vec<QueueEintrag>,
}

fn jetzt_iso() -> String {
    Local::now()
        .fixed_offset()
        .to_rfc3339_opts(SecondsFormat::Secs, false)
}

fn kuerze(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push('…');
    out
}

fn pruefe_feedback_id(id: &str) -> Result<String> {
    let id = id.trim();
    if id.is_empty() || id.len() > FEEDBACK_ID_MAX_LEN {
        return Err(Error::Rejected("invalid feedback id".into()));
    }
    if !id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return Err(Error::Rejected(format!("invalid feedback id: {id}")));
    }
    Ok(id.to_string())
}

fn thread_pfad(vault: &Vault, feedback_id: &str) -> Result<PathBuf> {
    let id = pruefe_feedback_id(feedback_id)?;
    let ordner = vault.path(THREADS_ORDNER);
    pruefe_keine_symlinks_im_pfad(vault.root(), &ordner)?;
    let pfad = ordner.join(format!("{id}.json"));
    if let Ok(meta) = std::fs::symlink_metadata(&pfad) {
        if meta.file_type().is_symlink() {
            return Err(Error::Rejected(format!(
                "{} is a symbolic link; feedback threads only live in real files",
                pfad.display()
            )));
        }
    }
    Ok(pfad)
}

fn pruefe_keine_symlinks_im_pfad(root: &Path, ziel: &Path) -> Result<()> {
    let rel = ziel
        .strip_prefix(root)
        .map_err(|_| Error::Rejected("path is outside vault".into()))?;
    let mut aktuell = root.to_path_buf();
    for teil in rel.components() {
        aktuell.push(teil);
        match std::fs::symlink_metadata(&aktuell) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(Error::Rejected(format!(
                    "{} is a symbolic link",
                    aktuell.display()
                )));
            }
            Ok(meta) if !meta.is_dir() => {
                return Err(Error::Rejected(format!(
                    "{} is not a directory",
                    aktuell.display()
                )));
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Err(e) => return Err(crate::error::io(&aktuell)(e)),
        }
    }
    Ok(())
}

fn queue_pfad(vault: &Vault) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(QUEUE_DATEI)
}

fn lese_thread_datei(vault: &Vault, feedback_id: &str) -> Result<Vec<ThreadEintrag>> {
    let pfad = thread_pfad(vault, feedback_id)?;
    let bytes = match std::fs::read(&pfad) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(crate::error::io(&pfad)(e)),
    };
    let datei: ThreadDatei = serde_json::from_slice(&bytes)
        .map_err(|e| Error::Rejected(format!("thread file unreadable: {e}")))?;
    Ok(datei.eintraege)
}

fn schreibe_thread_datei(
    vault: &Vault,
    feedback_id: &str,
    eintraege: &[ThreadEintrag],
) -> Result<()> {
    let pfad = thread_pfad(vault, feedback_id)?;
    let datei = ThreadDatei {
        schema: 1,
        feedback_id: feedback_id.to_string(),
        eintraege: eintraege.to_vec(),
    };
    write_json(&pfad, &datei)
}

/// Hard anti-nag rule: ONLY `Rueckfrage` and ready `Vorschau` (with variants)
/// may ever trigger a user badge/attention indicator.
pub fn ist_aufmerksamkeits_eintrag(eintrag: &ThreadEintrag) -> bool {
    match eintrag.art {
        ThreadEintragArt::Rueckfrage => true,
        ThreadEintragArt::Vorschau => !eintrag.varianten.is_empty(),
        ThreadEintragArt::Abnahme
        | ThreadEintragArt::Status
        | ThreadEintragArt::Info
        | ThreadEintragArt::NutzerAntwort
        | ThreadEintragArt::LegacyAntwort => false,
    }
}

/// Counts unanswered `Rueckfrage` and `Vorschau` entries in a single thread.
/// Closed feedbacks (`Erledigt` / `Verworfen`) never nag.
fn zaehle_offene_aufmerksamkeit(status: FeedbackStatus, eintraege: &[ThreadEintrag]) -> (u32, u32) {
    if status.abgeschlossen() {
        return (0, 0);
    }

    let gezielt_beantwortet: HashSet<&str> = eintraege
        .iter()
        .filter(|e| e.art == ThreadEintragArt::NutzerAntwort)
        .filter_map(|e| e.antwort_auf.as_deref())
        .collect();

    // A general reply without `antwort_auf` closes attention items posted before it.
    let letzte_allgemeine_antwort = eintraege
        .iter()
        .enumerate()
        .rev()
        .find(|(_, e)| e.art == ThreadEintragArt::NutzerAntwort && e.antwort_auf.is_none())
        .map(|(idx, _)| idx);

    let mut rueckfragen = 0u32;
    let mut vorschauen = 0u32;
    for (idx, eintrag) in eintraege.iter().enumerate() {
        if !ist_aufmerksamkeits_eintrag(eintrag) {
            continue;
        }
        if gezielt_beantwortet.contains(eintrag.id.as_str()) {
            continue;
        }
        if letzte_allgemeine_antwort.is_some_and(|antw_idx| antw_idx > idx) {
            continue;
        }
        match eintrag.art {
            ThreadEintragArt::Rueckfrage => rueckfragen += 1,
            ThreadEintragArt::Vorschau => vorschauen += 1,
            _ => {}
        }
    }
    (rueckfragen, vorschauen)
}

/// Computes the global anti-nag badge state from loaded threads.
/// Routine status, info, acceptance checks, and queued replies NEVER increment `gesamt`.
pub fn berechne_badge(
    threads: &[FeedbackThread],
    ausstehende_antworten: u32,
) -> FeedbackBadgeStand {
    let mut offene_rueckfragen = 0u32;
    let mut offene_vorschauen = 0u32;
    let mut thread_ids = Vec::new();
    for thread in threads {
        let (r, v) = zaehle_offene_aufmerksamkeit(thread.status, &thread.eintraege);
        if r > 0 || v > 0 {
            offene_rueckfragen += r;
            offene_vorschauen += v;
            thread_ids.push(thread.feedback_id.clone());
        }
    }
    let gesamt = offene_rueckfragen + offene_vorschauen;
    FeedbackBadgeStand {
        gesamt,
        offene_rueckfragen,
        offene_vorschauen,
        hat_hinweis: gesamt > 0,
        thread_ids,
        ausstehende_antworten,
    }
}

/// Builds a strictly redacted [`AutoKontext`] without API keys, tokens, URLs, emails,
/// user home paths (`/home/...`, `/Users/...`, `C:\Users\...`), or the vault path.
pub fn baue_auto_kontext(
    eingabe: &AutoKontextEingabe,
    app_version: &str,
    vault_root: Option<&Path>,
) -> AutoKontext {
    let bereinige_feld = |raw: &str, max: usize| -> String {
        let sauber = bereinige(raw);
        let red = redaktiere_mit_vault(sauber.trim(), vault_root);
        kuerze(&red, max)
    };

    let app_version = bereinige_feld(app_version, 64);
    let ansicht = bereinige_feld(&eingabe.ansicht, KURZ_MAX_ZEICHEN);
    let fenster = eingabe
        .fenster
        .as_deref()
        .map(|f| bereinige_feld(f, 64))
        .filter(|f| !f.is_empty());

    let inspektor_traces: Vec<String> = eingabe
        .inspektor_traces
        .iter()
        .rev()
        .take(TRACES_MAX)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|zeile| bereinige_feld(zeile, TRACE_ZEILE_MAX_ZEICHEN))
        .filter(|zeile| !zeile.is_empty())
        .collect();

    AutoKontext {
        app_version,
        ansicht,
        fenster,
        inspektor_traces,
        redaktiert: true,
    }
}

/// Validates variant count (2..=3), hard byte limits (per variant and total),
/// and sanitizes HTML/CSS/SVG payloads so no scripts, event handlers, `srcdoc`,
/// dangerous URIs, or external URLs survive.
pub fn pruefe_und_bereinige_vorschau(
    varianten: Vec<VorschauVarianteEingabe>,
) -> Result<Vec<VorschauVariante>> {
    if varianten.len() < VORSCHAU_VARIANTEN_MIN || varianten.len() > VORSCHAU_VARIANTEN_MAX {
        return Err(Error::Rejected(format!(
            "vorschau requires {VORSCHAU_VARIANTEN_MIN} to {VORSCHAU_VARIANTEN_MAX} variants, got {}",
            varianten.len()
        )));
    }

    let mut gesehene_ids = HashSet::new();
    let mut gesamt_bytes = 0usize;
    let mut ergebnis = Vec::with_capacity(varianten.len());

    for raw in varianten {
        let id = kuerze(bereinige(&raw.id).trim(), 32);
        if id.is_empty() {
            return Err(Error::Rejected("vorschau variant id is empty".into()));
        }
        if !gesehene_ids.insert(id.to_ascii_lowercase()) {
            return Err(Error::Rejected(format!(
                "duplicate vorschau variant id: {id}"
            )));
        }
        let titel = kuerze(bereinige(&raw.titel).trim(), KURZ_MAX_ZEICHEN);
        if titel.is_empty() {
            return Err(Error::Rejected(format!(
                "vorschau variant {id} has empty title"
            )));
        }
        let beschreibung = raw
            .beschreibung
            .as_deref()
            .map(|b| kuerze(bereinige(b).trim(), 500))
            .filter(|b| !b.is_empty());

        let bytes_vorher = raw.html.as_deref().map_or(0, str::len)
            + raw.css.as_deref().map_or(0, str::len)
            + raw.svg.as_deref().map_or(0, str::len);

        if bytes_vorher == 0 {
            return Err(Error::Rejected(format!(
                "vorschau variant {id} has no html, css, or svg snippet"
            )));
        }
        if bytes_vorher > VORSCHAU_SNIPPET_MAX_BYTES {
            return Err(Error::Rejected(format!(
                "vorschau variant {id} exceeds snippet limit ({bytes_vorher} > {VORSCHAU_SNIPPET_MAX_BYTES} bytes)"
            )));
        }
        gesamt_bytes = gesamt_bytes.saturating_add(bytes_vorher);
        if gesamt_bytes > VORSCHAU_GESAMT_MAX_BYTES {
            return Err(Error::Rejected(format!(
                "vorschau total exceeds limit ({gesamt_bytes} > {VORSCHAU_GESAMT_MAX_BYTES} bytes)"
            )));
        }

        let mut muster = Vec::new();
        let html = raw
            .html
            .as_deref()
            .map(|s| bereinige_markup(s, &mut muster))
            .filter(|s| !s.trim().is_empty());
        let css = raw
            .css
            .as_deref()
            .map(|s| bereinige_css(s, &mut muster))
            .filter(|s| !s.trim().is_empty());
        let svg = raw
            .svg
            .as_deref()
            .map(|s| bereinige_markup(s, &mut muster))
            .filter(|s| !s.trim().is_empty());

        let bytes_nachher = html.as_deref().map_or(0, str::len)
            + css.as_deref().map_or(0, str::len)
            + svg.as_deref().map_or(0, str::len);

        let mut eindeutig = Vec::new();
        for m in muster {
            if !eindeutig.contains(&m) {
                eindeutig.push(m);
            }
        }

        ergebnis.push(VorschauVariante {
            id,
            titel,
            beschreibung,
            html,
            css,
            svg,
            sanitization: SanitizationMeta {
                bereinigt: !eindeutig.is_empty(),
                entfernte_muster: eindeutig,
                bytes_vorher: bytes_vorher as u32,
                bytes_nachher: bytes_nachher as u32,
                limit_bytes: VORSCHAU_SNIPPET_MAX_BYTES as u32,
            },
        });
    }

    Ok(ergebnis)
}

fn merke(muster: &mut Vec<String>, name: &str) {
    if !muster.iter().any(|m| m == name) {
        muster.push(name.to_string());
    }
}

/// Strips dangerous tags, event handlers, `srcdoc`, dangerous URIs, and external URLs
/// from HTML/SVG snippets. Runs to a fixed point (up to `SANITIZE_MAX_PASSES`, failing closed).
fn bereinige_markup(input: &str, muster: &mut Vec<String>) -> String {
    let mut text = bereinige(input);
    let mut stabil = false;
    for _ in 0..SANITIZE_MAX_PASSES {
        let vorher = text.clone();
        for (tag, label) in [
            ("script", "script-tag"),
            ("iframe", "iframe-tag"),
            ("object", "object-tag"),
            ("embed", "embed-tag"),
            ("applet", "applet-tag"),
            ("foreignobject", "foreign-object-tag"),
            ("form", "form-tag"),
        ] {
            text = entferne_block_tag(&text, tag, label, muster);
        }
        for (tag, label) in [
            ("meta", "meta-tag"),
            ("link", "link-tag"),
            ("base", "base-tag"),
        ] {
            text = entferne_einzel_tag(&text, tag, label, muster);
        }
        text = entferne_unsichere_attribute(&text, muster);
        text = entferne_css_gefahren_in_markup(&text, muster);
        if text == vorher {
            stabil = true;
            break;
        }
    }
    if !stabil {
        merke(muster, "sanitize-pass-limit");
        return String::new();
    }
    text
}

fn ist_tag_trenner(b: u8) -> bool {
    b.is_ascii_whitespace() || matches!(b, b'>' | b'/')
}

fn entferne_block_tag(input: &str, tag: &str, label: &str, muster: &mut Vec<String>) -> String {
    let lower = input.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let open = format!("<{tag}");
    let close = format!("</{tag}");
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < input.len() {
        if lower[i..].starts_with(&open) {
            let after = i + open.len();
            if after == bytes.len() || ist_tag_trenner(bytes[after]) {
                merke(muster, label);
                // Find matching closing tag; if missing, drop until end of input (fail-closed).
                if let Some(rel_close) = lower[after..].find(&close) {
                    let close_start = after + rel_close;
                    if let Some(rel_gt) = lower[close_start..].find('>') {
                        i = close_start + rel_gt + 1;
                        continue;
                    }
                    break;
                } else {
                    break;
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn entferne_einzel_tag(input: &str, tag: &str, label: &str, muster: &mut Vec<String>) -> String {
    let lower = input.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let open = format!("<{tag}");
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < input.len() {
        if lower[i..].starts_with(&open) {
            let after = i + open.len();
            if after == bytes.len() || ist_tag_trenner(bytes[after]) {
                merke(muster, label);
                if let Some(rel_gt) = lower[after..].find('>') {
                    i = after + rel_gt + 1;
                    continue;
                }
                break;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Scans inside `<tag ...>` segments and strips dangerous attributes (`on*=`, `srcdoc=`,
/// attributes containing `javascript:`, `vbscript:`, `data:text/html`, or external URLs).
/// Quotes only open a quoted attribute value directly after `=` (ignoring optional whitespace)
/// so stray quotes inside unquoted values like `<img src=x" onerror=alert(1)>` cannot hide `>`.
/// Unclosed tags are dropped fail-closed.
fn entferne_unsichere_attribute(input: &str, muster: &mut Vec<String>) -> String {
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let bytes = input.as_bytes();

    while i < bytes.len() {
        if bytes[i] == b'<' && i + 1 < bytes.len() && bytes[i + 1].is_ascii_alphabetic() {
            let mut end = i + 1;
            let mut quote: Option<u8> = None;
            let mut nach_gleich = false;
            while end < bytes.len() {
                let b = bytes[end];
                if let Some(q) = quote {
                    if b == q {
                        quote = None;
                    }
                } else if b == b'>' {
                    break;
                } else if b == b'=' {
                    nach_gleich = true;
                } else if b.is_ascii_whitespace() {
                    // Preserve `nach_gleich` across optional whitespace between `=` and `"`.
                } else if (b == b'"' || b == b'\'') && nach_gleich {
                    quote = Some(b);
                    nach_gleich = false;
                } else {
                    nach_gleich = false;
                }
                end += 1;
            }
            if end < bytes.len() && bytes[end] == b'>' {
                let tag_inhalt = &input[i + 1..end];
                let sauber = bereinige_tag_inhalt(tag_inhalt, muster);
                out.push('<');
                out.push_str(&sauber);
                out.push('>');
                i = end + 1;
                continue;
            }
            // Fail-closed: drop unclosed opening tag (e.g. truncated quote or missing `>`).
            merke(muster, "unclosed-tag");
            break;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn bereinige_tag_inhalt(tag_inhalt: &str, muster: &mut Vec<String>) -> String {
    let bytes = tag_inhalt.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    // Preserve tag name.
    while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'/' {
        i += 1;
    }
    let mut out = String::from(&tag_inhalt[..i]);

    while i < len {
        // Preserve trailing `/` of self-closing tag.
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= len {
            break;
        }
        if bytes[i] == b'/' {
            out.push_str(" /");
            i += 1;
            continue;
        }

        let name_start = i;
        while i < len && !bytes[i].is_ascii_whitespace() && !matches!(bytes[i], b'=' | b'/' | b'>')
        {
            i += 1;
        }
        let name = &tag_inhalt[name_start..i];
        let name_lower = name.to_ascii_lowercase();

        let mut ws = i;
        while ws < len && bytes[ws].is_ascii_whitespace() {
            ws += 1;
        }

        let (hat_wert, val_raw, val_unquoted, next_i) = if ws < len && bytes[ws] == b'=' {
            let mut v = ws + 1;
            while v < len && bytes[v].is_ascii_whitespace() {
                v += 1;
            }
            if v < len && (bytes[v] == b'"' || bytes[v] == b'\'') {
                let q = bytes[v];
                let inner_start = v + 1;
                let mut inner_end = inner_start;
                while inner_end < len && bytes[inner_end] != q {
                    inner_end += 1;
                }
                let after = (inner_end + 1).min(len);
                (
                    true,
                    &tag_inhalt[v..after],
                    &tag_inhalt[inner_start..inner_end],
                    after,
                )
            } else {
                let val_start = v;
                while v < len && !bytes[v].is_ascii_whitespace() && bytes[v] != b'>' {
                    v += 1;
                }
                (
                    true,
                    &tag_inhalt[val_start..v],
                    &tag_inhalt[val_start..v],
                    v,
                )
            }
        } else {
            (false, "", "", i)
        };
        i = next_i;

        // Drop inline event handlers (`on*`).
        if name_lower.starts_with("on") && name_lower.len() >= 3 {
            merke(muster, "event-handler");
            continue;
        }
        if name_lower == "srcdoc" {
            merke(muster, "srcdoc");
            continue;
        }

        if hat_wert {
            if let Some(grund) = unsicherer_attributwert(&name_lower, val_unquoted) {
                merke(muster, grund);
                continue;
            }
            if name_lower == "style" {
                let style_dekodiert = dekodiere_html_entities(val_unquoted);
                let style_sauber = bereinige_css(&style_dekodiert, muster);
                if !style_sauber.trim().is_empty() {
                    out.push(' ');
                    out.push_str(name);
                    out.push_str("=\"");
                    out.push_str(&style_sauber.replace('"', "'"));
                    out.push('"');
                }
                continue;
            }
            out.push(' ');
            out.push_str(name);
            out.push('=');
            out.push_str(val_raw);
        } else if !name.is_empty() {
            out.push(' ');
            out.push_str(name);
        }
    }
    out
}

fn benannte_entity_zeichen(name_lower: &str) -> Option<char> {
    match name_lower {
        "colon" => Some(':'),
        "tab" => Some('\t'),
        "newline" => Some('\n'),
        "sol" => Some('/'),
        "bsol" => Some('\\'),
        "amp" => Some('&'),
        "lpar" => Some('('),
        "rpar" => Some(')'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "semi" => Some(';'),
        "period" => Some('.'),
        "num" => Some('#'),
        "quest" => Some('?'),
        "equals" => Some('='),
        "nbsp" => Some(' '),
        _ => None,
    }
}

fn dekodiere_html_entities_einmal(val: &str) -> String {
    let mut decoded = String::with_capacity(val.len());
    let bytes = val.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' && i + 2 < bytes.len() {
            if bytes[i + 1] == b'#' {
                let mut j = i + 2;
                let hex = bytes.get(j).is_some_and(|b| matches!(b, b'x' | b'X'));
                if hex {
                    j += 1;
                }
                let num_start = j;
                while j < bytes.len()
                    && j - num_start < 8
                    && ((hex && bytes[j].is_ascii_hexdigit())
                        || (!hex && bytes[j].is_ascii_digit()))
                {
                    j += 1;
                }
                let radix = if hex { 16 } else { 10 };
                if j > num_start {
                    if let Ok(code) = u32::from_str_radix(&val[num_start..j], radix) {
                        if let Some(ch) = char::from_u32(code) {
                            decoded.push(ch);
                            i = if bytes.get(j) == Some(&b';') {
                                j + 1
                            } else {
                                j
                            };
                            continue;
                        }
                    }
                }
            } else if bytes[i + 1].is_ascii_alphabetic() {
                let name_start = i + 1;
                let mut j = name_start;
                while j < bytes.len() && j - name_start < 12 && bytes[j].is_ascii_alphabetic() {
                    j += 1;
                }
                let name_lower = val[name_start..j].to_ascii_lowercase();
                if let Some(ch) = benannte_entity_zeichen(&name_lower) {
                    decoded.push(ch);
                    i = if bytes.get(j) == Some(&b';') {
                        j + 1
                    } else {
                        j
                    };
                    continue;
                }
            }
        }
        let ch = val[i..].chars().next().unwrap();
        decoded.push(ch);
        i += ch.len_utf8();
    }
    decoded
}

/// Decodes numeric and named HTML entities up to 4 passes (handling double-encoding).
fn dekodiere_html_entities(val: &str) -> String {
    let mut current = val.to_string();
    for _ in 0..4 {
        let next = dekodiere_html_entities_einmal(&current);
        if next == current {
            break;
        }
        current = next;
    }
    current
}

/// Decodes numeric and named HTML entities (including browser-compatible semicolon-less
/// forms and double-encoding) and strips ASCII whitespace/control chars so obfuscated
/// schemes like `java&#x09;script:` or `javascript&colon;` are detected reliably.
fn normalisiere_fuer_schema_pruefung(val: &str) -> String {
    dekodiere_html_entities(val)
        .chars()
        .filter(|c| !c.is_ascii_whitespace() && !c.is_control())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn unsicherer_attributwert(attr_name: &str, val: &str) -> Option<&'static str> {
    let norm = normalisiere_fuer_schema_pruefung(val);
    if norm.contains("javascript:") {
        return Some("javascript-uri");
    }
    if norm.contains("vbscript:") {
        return Some("vbscript-uri");
    }
    if norm.contains("data:text/html")
        || norm.contains("data:application/xhtml")
        || norm.contains("data:image/svg")
    {
        return Some("data-uri");
    }
    let ist_url_attr = matches!(
        attr_name,
        "href"
            | "xlink:href"
            | "src"
            | "action"
            | "formaction"
            | "poster"
            | "data"
            | "background"
            | "cite"
    );
    if ist_url_attr
        && (norm.starts_with("http:")
            || norm.starts_with("https:")
            || norm.starts_with("//")
            || norm.starts_with("file:")
            || norm.starts_with("ftp:"))
    {
        return Some("external-url");
    }
    if norm.contains("http://") || norm.contains("https://") {
        // Allow standard SVG/XML namespace declarations (`xmlns="http://www.w3.org/2000/svg"`).
        if !(attr_name == "xmlns" || attr_name.starts_with("xmlns:")) {
            return Some("external-url");
        }
    }
    None
}

fn entferne_css_gefahren_in_markup(input: &str, muster: &mut Vec<String>) -> String {
    // Also neutralize any inline `<style>...</style>` blocks (including unclosed `<style>`)
    // inside HTML/SVG snippets.
    let lower = input.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < input.len() {
        if lower[i..].starts_with("<style") {
            let after = i + "<style".len();
            if after == input.len() || ist_tag_trenner(lower.as_bytes()[after]) {
                if let Some(rel_gt) = lower[after..].find('>') {
                    let body_start = after + rel_gt + 1;
                    if let Some(rel_end) = lower[body_start..].find("</style") {
                        let body_end = body_start + rel_end;
                        let css_sauber = bereinige_css(&input[body_start..body_end], muster);
                        out.push_str(&input[i..body_start]);
                        out.push_str(&css_sauber);
                        i = body_end;
                        continue;
                    }
                    // Unclosed `<style>`: still sanitize the entire trailing CSS payload.
                    merke(muster, "unclosed-style");
                    let css_sauber = bereinige_css(&input[body_start..], muster);
                    out.push_str(&input[i..body_start]);
                    out.push_str(&css_sauber);
                    break;
                }
                // Unclosed `<style` opening tag without `>`: drop fail-closed.
                merke(muster, "unclosed-style");
                break;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Strips CSS comments (`/* ... */`, including unclosed `/*` to EOF) so patterns like
/// `expression/*x*/(...)` cannot evade detection.
fn entferne_css_kommentare(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'/' && bytes.get(i + 1) == Some(&b'*') {
            if let Some(rel_end) = input[i + 2..].find("*/") {
                i = i + 2 + rel_end + 2;
                continue;
            }
            // Unclosed CSS comment: drop to end of string.
            break;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Resolves CSS backslash escapes (`\<1..6 hex>[optional single whitespace]` or `\<char>`)
/// so obfuscated tokens like `@\69mport` or `u\72l(...)` are exposed before filtering.
fn dekodiere_css_escapes(input: &str, muster: &mut Vec<String>) -> String {
    if !input.contains('\\') {
        return input.to_string();
    }
    merke(muster, "css-escape");
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' {
            i += 1;
            if i >= bytes.len() {
                break;
            }
            if bytes[i].is_ascii_hexdigit() {
                let hex_start = i;
                while i < bytes.len() && i - hex_start < 6 && bytes[i].is_ascii_hexdigit() {
                    i += 1;
                }
                let hex_end = i;
                // CSS spec consumes one optional whitespace char (or CRLF) after a hex escape.
                if i < bytes.len() {
                    if bytes[i] == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
                        i += 2;
                    } else if bytes[i].is_ascii_whitespace() {
                        i += 1;
                    }
                }
                if let Ok(code) = u32::from_str_radix(&input[hex_start..hex_end], 16) {
                    if code != 0 {
                        if let Some(ch) = char::from_u32(code) {
                            out.push(ch);
                        }
                    }
                }
                continue;
            }
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Sanitizes CSS snippets: strips comments and decodes CSS escapes, then removes `@import`,
/// `expression(...)`, `-moz-binding`, `behavior:`, `javascript:`/`vbscript:`, external
/// `url(...)`, and `</style` breakout attempts in a fixed-point loop.
fn bereinige_css(input: &str, muster: &mut Vec<String>) -> String {
    let mut text = bereinige(input);
    let mut stabil = false;
    for _ in 0..SANITIZE_MAX_PASSES {
        let vorher = text.clone();
        text = entferne_css_kommentare(&text);
        text = dekodiere_css_escapes(&text, muster);
        text = entferne_css_import(&text, muster);
        text = entferne_css_urls(&text, muster);
        text = entferne_css_muster(&text, "expression(", "css-expression", muster);
        text = entferne_css_muster(&text, "-moz-binding", "css-binding", muster);
        text = entferne_css_muster(&text, "behavior:", "css-binding", muster);
        text = entferne_css_muster(&text, "javascript:", "javascript-uri", muster);
        text = entferne_css_muster(&text, "vbscript:", "vbscript-uri", muster);
        text = entferne_css_muster(&text, "</style", "style-breakout", muster);
        text = entferne_css_muster(&text, "<script", "script-tag", muster);
        if text == vorher {
            stabil = true;
            break;
        }
    }
    if !stabil {
        merke(muster, "sanitize-pass-limit");
        return String::new();
    }
    text
}

fn entferne_css_import(input: &str, muster: &mut Vec<String>) -> String {
    let lower = input.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        if lower[i..].starts_with("@import") {
            merke(muster, "css-import");
            let rest = &input[i..];
            let skip = rest.find([';', '\n']).map_or(rest.len(), |pos| pos + 1);
            i += skip;
            continue;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn entferne_css_urls(input: &str, muster: &mut Vec<String>) -> String {
    let lower = input.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        if lower[i..].starts_with("url(") {
            if let Some(rel_end) = lower[i + 4..].find(')') {
                let inner = input[i + 4..i + 4 + rel_end]
                    .trim()
                    .trim_matches(|c| c == '"' || c == '\'');
                let norm = normalisiere_fuer_schema_pruefung(inner);
                if norm.starts_with("http:")
                    || norm.starts_with("https:")
                    || norm.starts_with("//")
                    || norm.starts_with("file:")
                    || norm.starts_with("ftp:")
                {
                    merke(muster, "external-url");
                    i = i + 4 + rel_end + 1;
                    continue;
                }
                if norm.contains("javascript:") || norm.contains("vbscript:") {
                    merke(muster, "javascript-uri");
                    i = i + 4 + rel_end + 1;
                    continue;
                }
                if norm.contains("data:text/html") || norm.contains("data:image/svg") {
                    merke(muster, "data-uri");
                    i = i + 4 + rel_end + 1;
                    continue;
                }
            } else {
                // Fail-closed: CSS Syntax Level 3 auto-closes unclosed `url(...)` at EOF.
                merke(muster, "unclosed-css-url");
                break;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn entferne_css_muster(input: &str, ziel: &str, label: &str, muster: &mut Vec<String>) -> String {
    let lower = input.to_ascii_lowercase();
    if !lower.contains(ziel) {
        return input.to_string();
    }
    merke(muster, label);
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        if lower[i..].starts_with(ziel) {
            i += ziel.len();
            continue;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn pruefe_feedback_existiert(vault: &Vault, feedback_id: &str) -> Result<FeedbackEintrag> {
    let id = pruefe_feedback_id(feedback_id)?;
    let liste = feedback::feedback_liste(vault)?;
    liste
        .into_iter()
        .find(|e| e.id.eq_ignore_ascii_case(&id))
        .ok_or_else(|| Error::Rejected(format!("no feedback with id {id}")))
}

fn haenge_eintrag_an_gesperrt(
    vault: &Vault,
    feedback_id: &str,
    eintrag: ThreadEintrag,
) -> Result<(ThreadEintrag, bool)> {
    let basis = pruefe_feedback_existiert(vault, feedback_id)?;
    let mut eintraege = lese_thread_datei(vault, &basis.id)?;
    if let Some(vorhanden) = eintraege.iter().find(|e| e.id == eintrag.id) {
        return Ok((vorhanden.clone(), true));
    }
    eintraege.push(eintrag.clone());
    schreibe_thread_datei(vault, &basis.id, &eintraege)?;
    if eintrag.art == ThreadEintragArt::NutzerAntwort {
        match eintrag.aktion {
            Some(NutzerAktion::ErledigtVerwerfen | NutzerAktion::AbnahmePasst)
                if !basis.status.abgeschlossen() =>
            {
                let _ = feedback::feedback_beantworten(
                    vault,
                    &basis.id,
                    FeedbackStatus::Erledigt,
                    None,
                );
            }
            Some(NutzerAktion::AbnahmeKaputt) if basis.status.abgeschlossen() => {
                let _ = feedback::feedback_beantworten(
                    vault,
                    &basis.id,
                    FeedbackStatus::InArbeit,
                    None,
                );
            }
            _ => {}
        }
    }
    Ok((eintrag, false))
}

fn haenge_eintrag_an(
    vault: &Vault,
    feedback_id: &str,
    eintrag: ThreadEintrag,
) -> Result<(ThreadEintrag, bool)> {
    let _guard = io_sperre();
    haenge_eintrag_an_gesperrt(vault, feedback_id, eintrag)
}

/// Validates and cleans text and 1-click options for a `rueckfrage` entry.
pub fn pruefe_rueckfrage(text: &str, optionen: Vec<String>) -> Result<(String, Vec<String>)> {
    let text = kuerze(bereinige(text).trim(), TEXT_MAX_ZEICHEN);
    if text.is_empty() {
        return Err(Error::Rejected("rueckfrage text is empty".into()));
    }
    let optionen: Vec<String> = optionen
        .into_iter()
        .map(|o| kuerze(bereinige(&o).trim(), KURZ_MAX_ZEICHEN))
        .filter(|o| !o.is_empty())
        .take(OPTIONEN_MAX)
        .collect();
    if optionen.is_empty() {
        return Err(Error::Rejected(
            "rueckfrage requires at least one 1-click option".into(),
        ));
    }
    Ok((text, optionen))
}

/// Validates and cleans text together with 2–3 preview variants for a `vorschau` entry.
pub fn pruefe_vorschau(
    text: &str,
    varianten: Vec<VorschauVarianteEingabe>,
) -> Result<(String, Vec<VorschauVariante>)> {
    let text = kuerze(bereinige(text).trim(), TEXT_MAX_ZEICHEN);
    if text.is_empty() {
        return Err(Error::Rejected("vorschau text is empty".into()));
    }
    let varianten = pruefe_und_bereinige_vorschau(varianten)?;
    Ok((text, varianten))
}

/// Appends a `rueckfrage` entry with 1-click options to a feedback thread.
pub fn fuege_rueckfrage_hinzu(
    vault: &Vault,
    feedback_id: &str,
    text: &str,
    optionen: Vec<String>,
) -> Result<ThreadEintrag> {
    let (text, optionen) = pruefe_rueckfrage(text, optionen)?;
    let eintrag = ThreadEintrag {
        id: Id::new().to_string(),
        art: ThreadEintragArt::Rueckfrage,
        erstellt: jetzt_iso(),
        text,
        optionen,
        varianten: Vec::new(),
        release_version: None,
        aktion: None,
        ausgewaehlte_option: None,
        antwort_auf: None,
        auto_kontext: None,
        ausstehend: false,
    };
    let (gespeichert, _) = haenge_eintrag_an(vault, feedback_id, eintrag)?;
    Ok(gespeichert)
}

/// Appends a sanitized `vorschau` entry with 2–3 A/B/C HTML/CSS/SVG variants to a feedback thread.
pub fn fuege_vorschau_hinzu(
    vault: &Vault,
    feedback_id: &str,
    text: &str,
    varianten: Vec<VorschauVarianteEingabe>,
) -> Result<ThreadEintrag> {
    let (text, varianten) = pruefe_vorschau(text, varianten)?;
    let eintrag = ThreadEintrag {
        id: Id::new().to_string(),
        art: ThreadEintragArt::Vorschau,
        erstellt: jetzt_iso(),
        text,
        optionen: Vec::new(),
        varianten,
        release_version: None,
        aktion: None,
        ausgewaehlte_option: None,
        antwort_auf: None,
        auto_kontext: None,
        ausstehend: false,
    };
    let (gespeichert, _) = haenge_eintrag_an(vault, feedback_id, eintrag)?;
    Ok(gespeichert)
}

/// Appends a post-release `abnahme` check ("Passt" / "Noch kaputt") to a feedback thread.
pub fn fuege_abnahme_hinzu(
    vault: &Vault,
    feedback_id: &str,
    text: &str,
    release_version: Option<String>,
) -> Result<ThreadEintrag> {
    let text = kuerze(bereinige(text).trim(), TEXT_MAX_ZEICHEN);
    if text.is_empty() {
        return Err(Error::Rejected("abnahme text is empty".into()));
    }
    let release_version = release_version
        .as_deref()
        .map(|v| kuerze(bereinige(v).trim(), 64))
        .filter(|v| !v.is_empty());
    let eintrag = ThreadEintrag {
        id: Id::new().to_string(),
        art: ThreadEintragArt::Abnahme,
        erstellt: jetzt_iso(),
        text,
        optionen: vec!["Passt".into(), "Noch kaputt".into()],
        varianten: Vec::new(),
        release_version,
        aktion: None,
        ausgewaehlte_option: None,
        antwort_auf: None,
        auto_kontext: None,
        ausstehend: false,
    };
    let (gespeichert, _) = haenge_eintrag_an(vault, feedback_id, eintrag)?;
    Ok(gespeichert)
}

/// Appends a routine `status` entry (never triggers anti-nag badge).
pub fn fuege_status_hinzu(vault: &Vault, feedback_id: &str, text: &str) -> Result<ThreadEintrag> {
    fuege_hinweis_hinzu(vault, feedback_id, ThreadEintragArt::Status, text)
}

/// Appends an informational `info` entry (never triggers anti-nag badge).
pub fn fuege_info_hinzu(vault: &Vault, feedback_id: &str, text: &str) -> Result<ThreadEintrag> {
    fuege_hinweis_hinzu(vault, feedback_id, ThreadEintragArt::Info, text)
}

fn fuege_hinweis_hinzu(
    vault: &Vault,
    feedback_id: &str,
    art: ThreadEintragArt,
    text: &str,
) -> Result<ThreadEintrag> {
    let text = kuerze(bereinige(text).trim(), TEXT_MAX_ZEICHEN);
    if text.is_empty() {
        return Err(Error::Rejected("entry text is empty".into()));
    }
    let eintrag = ThreadEintrag {
        id: Id::new().to_string(),
        art,
        erstellt: jetzt_iso(),
        text,
        optionen: Vec::new(),
        varianten: Vec::new(),
        release_version: None,
        aktion: None,
        ausgewaehlte_option: None,
        antwort_auf: None,
        auto_kontext: None,
        ausstehend: false,
    };
    let (gespeichert, _) = haenge_eintrag_an(vault, feedback_id, eintrag)?;
    Ok(gespeichert)
}

fn standard_text_fuer_aktion(aktion: NutzerAktion) -> &'static str {
    match aktion {
        NutzerAktion::SoBauen => "So bauen",
        NutzerAktion::Aendern => "Ändern",
        NutzerAktion::ErledigtVerwerfen => "Erledigt / Verwerfen",
        NutzerAktion::AbnahmePasst => "Passt",
        NutzerAktion::AbnahmeKaputt => "Noch kaputt",
        NutzerAktion::Freitext => "",
    }
}

fn baue_nutzer_antwort_eintrag(
    vault: &Vault,
    eingabe: &NutzerAntwortEingabe,
    app_version: &str,
) -> Result<(String, ThreadEintrag)> {
    let feedback_id = pruefe_feedback_id(&eingabe.feedback_id)?;
    let antwort_id = match eingabe.antwort_id.as_deref().map(str::trim) {
        Some(id) if !id.is_empty() => pruefe_feedback_id(id)?,
        _ => Id::new().to_string(),
    };
    let ausgewaehlte_option = eingabe
        .ausgewaehlte_option
        .as_deref()
        .map(|o| kuerze(bereinige(o).trim(), KURZ_MAX_ZEICHEN))
        .filter(|o| !o.is_empty());
    let freitext = eingabe
        .freitext
        .as_deref()
        .map(|t| kuerze(bereinige(t).trim(), TEXT_MAX_ZEICHEN))
        .filter(|t| !t.is_empty());

    let text = if let Some(t) = freitext {
        t
    } else if let Some(opt) = &ausgewaehlte_option {
        opt.clone()
    } else {
        let std_text = standard_text_fuer_aktion(eingabe.aktion);
        if std_text.is_empty() {
            return Err(Error::Rejected(
                "freitext reply requires text or a selected option".into(),
            ));
        }
        std_text.to_string()
    };

    let antwort_auf = eingabe
        .antwort_auf
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(pruefe_feedback_id)
        .transpose()?;

    let auto_kontext = eingabe
        .auto_kontext
        .as_ref()
        .map(|k| baue_auto_kontext(k, app_version, Some(vault.root())));

    let eintrag = ThreadEintrag {
        id: antwort_id.clone(),
        art: ThreadEintragArt::NutzerAntwort,
        erstellt: jetzt_iso(),
        text,
        optionen: Vec::new(),
        varianten: Vec::new(),
        release_version: None,
        aktion: Some(eingabe.aktion),
        ausgewaehlte_option,
        antwort_auf,
        auto_kontext,
        ausstehend: true,
    };
    Ok((feedback_id, eintrag))
}

fn queue_lesen_gesperrt(vault: &Vault) -> Result<Vec<QueueEintrag>> {
    let pfad = queue_pfad(vault);
    let bytes = match std::fs::read(&pfad) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(crate::error::io(&pfad)(e)),
    };
    let datei: QueueDatei = serde_json::from_slice(&bytes)
        .map_err(|e| Error::Rejected(format!("offline queue unreadable: {e}")))?;
    Ok(datei.eintraege)
}

/// Reads all pending entries from the device-local offline reply queue.
pub fn queue_lesen(vault: &Vault) -> Result<Vec<QueueEintrag>> {
    let _guard = io_sperre();
    queue_lesen_gesperrt(vault)
}

fn queue_schreiben_gesperrt(vault: &Vault, eintraege: &[QueueEintrag]) -> Result<()> {
    let pfad = queue_pfad(vault);
    let datei = QueueDatei {
        schema: 1,
        eintraege: eintraege.to_vec(),
    };
    write_json(&pfad, &datei)
}

fn queue_einreihen_gesperrt(
    vault: &Vault,
    eingabe: NutzerAntwortEingabe,
    app_version: &str,
) -> Result<QueueEintrag> {
    let (feedback_id, eintrag) = baue_nutzer_antwort_eintrag(vault, &eingabe, app_version)?;
    let mut liste = queue_lesen_gesperrt(vault)?;
    if let Some(vorhanden) = liste.iter().find(|q| q.antwort_id == eintrag.id) {
        return Ok(vorhanden.clone());
    }
    let neu = QueueEintrag {
        antwort_id: eintrag.id.clone(),
        feedback_id,
        erstellt_am: eintrag.erstellt.clone(),
        eintrag,
        versuche: 0,
        letzter_fehler: None,
    };
    liste.push(neu.clone());
    queue_schreiben_gesperrt(vault, &liste)?;
    Ok(neu)
}

/// Crash-safely enqueues a user reply in `.lern/feedback-antwort-queue.json`.
/// Idempotent: if an item with the same `antwort_id` is already queued, returns it without duplicating.
pub fn queue_einreihen(
    vault: &Vault,
    eingabe: NutzerAntwortEingabe,
    app_version: &str,
) -> Result<QueueEintrag> {
    let _guard = io_sperre();
    queue_einreihen_gesperrt(vault, eingabe, app_version)
}

fn queue_flushen_gesperrt(vault: &Vault) -> Result<QueueFlushErgebnis> {
    let liste = queue_lesen_gesperrt(vault)?;
    if liste.is_empty() {
        return Ok(QueueFlushErgebnis::default());
    }

    let mut verbleibend = Vec::new();
    let mut ergebnis = QueueFlushErgebnis::default();

    for mut item in liste {
        let mut gespeichert_eintrag = item.eintrag.clone();
        gespeichert_eintrag.ausstehend = false;
        match haenge_eintrag_an_gesperrt(vault, &item.feedback_id, gespeichert_eintrag) {
            Ok((_, true)) => {
                ergebnis.uebersprungen_duplikat += 1;
            }
            Ok((_, false)) => {
                ergebnis.synchronisiert += 1;
            }
            Err(e) => {
                item.versuche = item.versuche.saturating_add(1);
                item.letzter_fehler = Some(e.to_string());
                verbleibend.push(item);
                ergebnis.fehlgeschlagen += 1;
            }
        }
    }

    ergebnis.verbleibend = verbleibend.len() as u32;
    queue_schreiben_gesperrt(vault, &verbleibend)?;
    Ok(ergebnis)
}

/// Flushes all pending offline replies into `eingang/feedback/threads/<id>.json`.
/// Idempotent: replies whose `antwort_id` already exists in the target thread are
/// deduplicated and removed from the queue without writing a duplicate.
pub fn queue_flushen(vault: &Vault) -> Result<QueueFlushErgebnis> {
    let _guard = io_sperre();
    queue_flushen_gesperrt(vault)
}

/// Submits a user reply: persists it crash-safely in the offline queue first and,
/// unless `nur_warteschlange` is true, flushes it immediately into the synced thread file.
pub fn antwort_absenden(
    vault: &Vault,
    eingabe: NutzerAntwortEingabe,
    app_version: &str,
    nur_warteschlange: bool,
) -> Result<ThreadAntwortErgebnis> {
    let _guard = io_sperre();
    let eingereiht = queue_einreihen_gesperrt(vault, eingabe, app_version)?;
    if nur_warteschlange {
        return Ok(ThreadAntwortErgebnis {
            antwort_id: eingereiht.antwort_id,
            sofort_gespeichert: false,
            in_warteschlange: true,
            eintrag: eingereiht.eintrag,
        });
    }

    let _ = queue_flushen_gesperrt(vault)?;
    let noch_in_queue = queue_lesen_gesperrt(vault)?
        .into_iter()
        .any(|q| q.antwort_id == eingereiht.antwort_id);
    let mut eintrag = eingereiht.eintrag;
    eintrag.ausstehend = noch_in_queue;
    Ok(ThreadAntwortErgebnis {
        antwort_id: eingereiht.antwort_id,
        sofort_gespeichert: !noch_in_queue,
        in_warteschlange: noch_in_queue,
        eintrag,
    })
}

/// Reconciles the feedback frontmatter status with thread entries so threads already closed
/// by the user (`ErledigtVerwerfen` / `AbnahmePasst`, including pending offline replies or
/// legacy threads written before status sync) are recognized as `Erledigt`.
fn abgeglichener_status(
    basis_status: FeedbackStatus,
    eintraege: &[ThreadEintrag],
) -> FeedbackStatus {
    let mut status = basis_status;
    for eintrag in eintraege {
        match eintrag.art {
            ThreadEintragArt::NutzerAntwort => match eintrag.aktion {
                Some(NutzerAktion::ErledigtVerwerfen | NutzerAktion::AbnahmePasst) => {
                    if !status.abgeschlossen() {
                        status = FeedbackStatus::Erledigt;
                    }
                }
                Some(NutzerAktion::AbnahmeKaputt) => {
                    status = FeedbackStatus::InArbeit;
                }
                _ => {}
            },
            ThreadEintragArt::Rueckfrage
            | ThreadEintragArt::Vorschau
            | ThreadEintragArt::Abnahme
                if !basis_status.abgeschlossen() && status.abgeschlossen() =>
            {
                status = FeedbackStatus::InArbeit;
            }
            _ => {}
        }
    }
    status
}

fn baue_thread_fuer_eintrag(
    vault: &Vault,
    basis: FeedbackEintrag,
    queue: &[QueueEintrag],
) -> FeedbackThread {
    let mut eintraege = Vec::new();

    // Backward-compatible legacy lead answer from Markdown frontmatter.
    if let Some(antwort) = basis.antwort.as_deref().filter(|s| !s.trim().is_empty()) {
        eintraege.push(ThreadEintrag {
            id: format!("legacy-{}", basis.id),
            art: ThreadEintragArt::LegacyAntwort,
            erstellt: basis
                .antwort_am
                .clone()
                .or_else(|| basis.erstellt.clone())
                .unwrap_or_default(),
            text: antwort.to_string(),
            optionen: Vec::new(),
            varianten: Vec::new(),
            release_version: None,
            aktion: None,
            ausgewaehlte_option: None,
            antwort_auf: None,
            auto_kontext: None,
            ausstehend: false,
        });
    }

    if let Ok(gespeichert) = lese_thread_datei(vault, &basis.id) {
        eintraege.extend(gespeichert);
    }

    // Overlay pending offline replies for this thread without duplicating already-synced IDs.
    let vorhandene_ids: HashSet<String> = eintraege.iter().map(|e| e.id.clone()).collect();
    for q in queue {
        if q.feedback_id.eq_ignore_ascii_case(&basis.id) && !vorhandene_ids.contains(&q.antwort_id)
        {
            let mut e = q.eintrag.clone();
            e.ausstehend = true;
            eintraege.push(e);
        }
    }

    let status = abgeglichener_status(basis.status, &eintraege);
    let (offene_rueckfragen, offene_vorschauen) = zaehle_offene_aufmerksamkeit(status, &eintraege);

    FeedbackThread {
        feedback_id: basis.id,
        titel: basis.titel,
        text: basis.text,
        screenshot: basis.screenshot,
        status,
        erstellt: basis.erstellt,
        ansicht: basis.ansicht,
        eintraege,
        offene_rueckfragen,
        offene_vorschauen,
        benoetigt_aufmerksamkeit: offene_rueckfragen > 0 || offene_vorschauen > 0,
    }
}

/// Safely resolves the attached screenshot file of a feedback thread inside
/// `eingang/feedback/bilder/`. Returns `Ok(None)` if the feedback has no screenshot
/// or the image file is absent on this device (e.g. excluded via `.gitignore`).
pub fn screenshot_pfad_fuer_thread(vault: &Vault, feedback_id: &str) -> Result<Option<PathBuf>> {
    let _guard = io_sperre();
    let basis = pruefe_feedback_existiert(vault, feedback_id)?;
    let Some(rel) = basis
        .screenshot
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(None);
    };
    let Some(dateiname) = rel.strip_prefix("bilder/") else {
        return Ok(None);
    };
    if dateiname.is_empty()
        || dateiname.contains('/')
        || dateiname.contains('\\')
        || dateiname == "."
        || dateiname == ".."
        || dateiname.contains('\0')
    {
        return Ok(None);
    }
    let ordner = vault.path("eingang/feedback/bilder");
    pruefe_keine_symlinks_im_pfad(vault.root(), &ordner)?;
    let pfad = ordner.join(dateiname);
    match std::fs::symlink_metadata(&pfad) {
        Ok(meta) if meta.file_type().is_file() => Ok(Some(pfad)),
        Ok(_) => Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(crate::error::io(&pfad)(e)),
    }
}

/// Loads one feedback thread by ID (including legacy frontmatter answer and pending offline replies).
pub fn lade_thread(vault: &Vault, feedback_id: &str) -> Result<FeedbackThread> {
    let _guard = io_sperre();
    let basis = pruefe_feedback_existiert(vault, feedback_id)?;
    let queue = queue_lesen_gesperrt(vault).unwrap_or_default();
    Ok(baue_thread_fuer_eintrag(vault, basis, &queue))
}

/// Loads all feedback threads in the vault (newest first, matching `feedback::feedback_liste`).
pub fn lade_alle_threads(vault: &Vault) -> Result<Vec<FeedbackThread>> {
    let _guard = io_sperre();
    let liste = feedback::feedback_liste(vault)?;
    let queue = queue_lesen_gesperrt(vault).unwrap_or_default();
    Ok(liste
        .into_iter()
        .map(|basis| baue_thread_fuer_eintrag(vault, basis, &queue))
        .collect())
}

/// Returns the anti-nag badge summary for the open vault.
pub fn badge_stand(vault: &Vault) -> Result<FeedbackBadgeStand> {
    let _guard = io_sperre();
    let liste = feedback::feedback_liste(vault)?;
    let queue = queue_lesen_gesperrt(vault).unwrap_or_default();
    let queue_len = queue.len() as u32;
    let threads: Vec<FeedbackThread> = liste
        .into_iter()
        .map(|basis| baue_thread_fuer_eintrag(vault, basis, &queue))
        .collect();
    Ok(berechne_badge(&threads, queue_len))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::feedback::{Feedback, Kontext};

    fn test_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test-pc").unwrap();
        (dir, v)
    }

    fn lege_feedback_an(vault: &Vault, text: &str) -> String {
        let fb = Feedback {
            text: text.into(),
            kontext: Kontext {
                ansicht: "lernen".into(),
                app_version: "0.8.61".into(),
                ..Kontext::default()
            },
            ..Feedback::default()
        };
        feedback::speichere(vault, &fb).unwrap();
        feedback::feedback_liste(vault).unwrap()[0].id.clone()
    }

    fn beispiel_varianten() -> Vec<VorschauVarianteEingabe> {
        vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Kompakt".into(),
                beschreibung: Some("Schmale Leiste".into()),
                html: Some("<div class=\"card\"><button>So bauen</button></div>".into()),
                css: Some(".card { padding: 8px; color: #fff; }".into()),
                svg: None,
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Mit Icon".into(),
                beschreibung: None,
                html: Some("<div class=\"card\"><span>Neu</span></div>".into()),
                css: None,
                svg: Some(
                    "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 16 16\"><circle cx=\"8\" cy=\"8\" r=\"6\"/></svg>"
                        .into(),
                ),
            },
        ]
    }

    #[test]
    fn thread_roundtrip_und_abwaertskompatibilitaet_bestehender_eintraege() {
        let (_dir, vault) = test_vault();
        let id = lege_feedback_an(&vault, "Button im Brett zu klein");

        // Legacy lead answer in Markdown frontmatter must still appear cleanly in the thread.
        feedback::feedback_beantworten(
            &vault,
            &id,
            FeedbackStatus::Geplant,
            Some("Schauen wir uns an."),
        )
        .unwrap();

        let rf = fuege_rueckfrage_hinzu(
            &vault,
            &id,
            "Soll der Knopf links oder rechts sitzen?",
            vec!["Links".into(), "Rechts".into()],
        )
        .unwrap();
        let vs = fuege_vorschau_hinzu(&vault, &id, "Zwei Entwürfe", beispiel_varianten()).unwrap();
        let ab = fuege_abnahme_hinzu(
            &vault,
            &id,
            "Bitte nach Update prüfen",
            Some("0.8.62".into()),
        )
        .unwrap();

        // User replies to the question.
        let antw = antwort_absenden(
            &vault,
            NutzerAntwortEingabe {
                feedback_id: id.clone(),
                antwort_id: Some("antw-1".into()),
                antwort_auf: Some(rf.id.clone()),
                aktion: NutzerAktion::SoBauen,
                ausgewaehlte_option: Some("Links".into()),
                freitext: Some("Links passt perfekt.".into()),
                auto_kontext: Some(AutoKontextEingabe {
                    ansicht: "brett".into(),
                    fenster: Some("1440x900".into()),
                    inspektor_traces: vec!["click button.save".into()],
                }),
            },
            "0.8.61",
            false,
        )
        .unwrap();
        assert!(antw.sofort_gespeichert);
        assert!(!antw.in_warteschlange);

        let thread = lade_thread(&vault, &id).unwrap();
        assert_eq!(thread.feedback_id, id);
        assert_eq!(thread.status, FeedbackStatus::Geplant);
        assert_eq!(thread.eintraege.len(), 5);
        assert_eq!(thread.eintraege[0].art, ThreadEintragArt::LegacyAntwort);
        assert_eq!(thread.eintraege[0].text, "Schauen wir uns an.");
        assert_eq!(thread.eintraege[1].id, rf.id);
        assert_eq!(thread.eintraege[2].id, vs.id);
        assert_eq!(thread.eintraege[3].id, ab.id);
        assert_eq!(thread.eintraege[4].id, "antw-1");
        assert_eq!(thread.eintraege[4].aktion, Some(NutzerAktion::SoBauen));
        assert_eq!(
            thread.eintraege[4].ausgewaehlte_option.as_deref(),
            Some("Links")
        );
        assert_eq!(thread.eintraege[4].text, "Links passt perfekt.");
        assert_eq!(
            thread.eintraege[4]
                .auto_kontext
                .as_ref()
                .unwrap()
                .app_version,
            "0.8.61"
        );
        // Existing feedback_liste stays completely intact.
        let legacy_liste = feedback::feedback_liste(&vault).unwrap();
        assert_eq!(legacy_liste.len(), 1);
        assert_eq!(
            legacy_liste[0].antwort.as_deref(),
            Some("Schauen wir uns an.")
        );
    }

    #[test]
    fn vorschau_groessenlimit_und_variantenzahl_werden_hart_erzwungen() {
        // Fewer than 2 variants rejected.
        let nur_eine = vec![beispiel_varianten().remove(0)];
        assert!(pruefe_und_bereinige_vorschau(nur_eine).is_err());

        // More than 3 variants rejected.
        let mut vier = beispiel_varianten();
        vier.push(VorschauVarianteEingabe {
            id: "C".into(),
            titel: "C".into(),
            html: Some("<p>C</p>".into()),
            ..Default::default()
        });
        vier.push(VorschauVarianteEingabe {
            id: "D".into(),
            titel: "D".into(),
            html: Some("<p>D</p>".into()),
            ..Default::default()
        });
        assert!(pruefe_und_bereinige_vorschau(vier).is_err());

        // Single snippet over VORSCHAU_SNIPPET_MAX_BYTES rejected.
        let mut zu_gross = beispiel_varianten();
        zu_gross[0].html = Some("a".repeat(VORSCHAU_SNIPPET_MAX_BYTES + 1));
        assert!(pruefe_und_bereinige_vorschau(zu_gross).is_err());

        // Total over VORSCHAU_GESAMT_MAX_BYTES across 3 variants rejected (3 * 15 KiB = 45 KiB > 40 KiB).
        let gross_15k = "x".repeat(15 * 1024);
        let gesamt_zu_gross = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "A".into(),
                html: Some(gross_15k.clone()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "B".into(),
                html: Some(gross_15k.clone()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "C".into(),
                titel: "C".into(),
                html: Some(gross_15k),
                ..Default::default()
            },
        ];
        assert!(pruefe_und_bereinige_vorschau(gesamt_zu_gross).is_err());
    }

    #[test]
    fn vorschau_sanitization_entfernt_scripts_event_handler_srcdoc_und_externe_urls() {
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Angriff".into(),
                beschreibung: None,
                html: Some(concat!(
                    "<div onclick=\"alert(1)\" onmouseover='evil()'>Hallo</div>",
                    "<script>steal()</script>",
                    "<scr<script>ipt>nested()</script>",
                    "<iframe srcdoc=\"<script>x</script>\" src=\"https://evil.example/x\"></iframe>",
                    "<a href=\"javascript:alert(1)\">Klick</a>",
                    "<a href=\"java&#x09;script:alert(2)\">Obf</a>",
                    "<img src=\"https://evil.example/pixel.png\" onerror=\"boom()\">",
                    "<div srcdoc=\"evil\">OK</div>"
                ).into()),
                css: Some(concat!(
                    "@import url('https://evil.example/a.css');\n",
                    ".box { background: url(https://evil.example/bg.png); width: expression(alert(1)); color: red; }"
                ).into()),
                svg: Some(concat!(
                    "<svg xmlns=\"http://www.w3.org/2000/svg\" onload=\"alert(1)\">",
                    "<foreignObject><script>x()</script></foreignObject>",
                    "<rect width=\"10\" height=\"10\"/>",
                    "</svg>"
                ).into()),
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Sauber".into(),
                beschreibung: None,
                html: Some("<div class=\"ok\">Sicher</div>".into()),
                css: Some(".ok { padding: 4px; }".into()),
                svg: None,
            },
        ];

        let sauber = pruefe_und_bereinige_vorschau(varianten).unwrap();
        let a = &sauber[0];
        assert!(a.sanitization.bereinigt);
        assert!(a
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "script-tag"));
        assert!(a
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "event-handler"));
        assert!(a
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "javascript-uri"));
        assert!(a
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "external-url"));
        assert!(a
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "srcdoc"));
        assert!(a
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "css-import"));

        let html = a.html.as_deref().unwrap_or("");
        let css = a.css.as_deref().unwrap_or("");
        let svg = a.svg.as_deref().unwrap_or("");
        let alles = format!("{html}\n{css}\n{svg}").to_ascii_lowercase();
        for verboten in [
            "<script",
            "onclick",
            "onmouseover",
            "onerror",
            "onload",
            "javascript:",
            "srcdoc",
            "<iframe",
            "foreignobject",
            "https://evil.example",
            "@import",
            "expression(",
        ] {
            assert!(
                !alles.contains(verboten),
                "forbidden pattern survived: {verboten} in {alles}"
            );
        }
        // Safe content & SVG xmlns stay intact.
        assert!(html.contains("Hallo"));
        assert!(css.contains("color: red"));
        assert!(svg.contains("<rect width=\"10\" height=\"10\""));
        assert!(!sauber[1].sanitization.bereinigt);
    }

    #[test]
    fn offline_queue_ist_crashsicher_und_idempotent() {
        let (_dir, vault) = test_vault();
        let id = lege_feedback_an(&vault, "Offline-Test");

        let eingabe = NutzerAntwortEingabe {
            feedback_id: id.clone(),
            antwort_id: Some("idem-key-42".into()),
            antwort_auf: None,
            aktion: NutzerAktion::Aendern,
            ausgewaehlte_option: Some("B".into()),
            freitext: Some("Bitte Schrift etwas größer".into()),
            auto_kontext: None,
        };

        // Enqueue offline twice with the same antwort_id -> deduplicated in queue.
        let q1 = antwort_absenden(&vault, eingabe.clone(), "0.8.61", true).unwrap();
        assert!(!q1.sofort_gespeichert);
        assert!(q1.in_warteschlange);
        let q2 = queue_einreihen(&vault, eingabe.clone(), "0.8.61").unwrap();
        assert_eq!(q2.antwort_id, "idem-key-42");
        assert_eq!(queue_lesen(&vault).unwrap().len(), 1);

        // Thread view overlays pending reply immediately.
        let vor_flush = lade_thread(&vault, &id).unwrap();
        assert_eq!(vor_flush.eintraege.len(), 1);
        assert!(vor_flush.eintraege[0].ausstehend);

        // First flush writes entry to synced thread file and clears queue.
        let r1 = queue_flushen(&vault).unwrap();
        assert_eq!(r1.synchronisiert, 1);
        assert_eq!(r1.uebersprungen_duplikat, 0);
        assert_eq!(r1.verbleibend, 0);
        assert!(queue_lesen(&vault).unwrap().is_empty());

        // Simulating crash-recovery replay with the same antwort_id: must NOT create duplicate!
        queue_einreihen(&vault, eingabe, "0.8.61").unwrap();
        let r2 = queue_flushen(&vault).unwrap();
        assert_eq!(r2.synchronisiert, 0);
        assert_eq!(r2.uebersprungen_duplikat, 1);
        assert_eq!(r2.verbleibend, 0);

        let nach_flush = lade_thread(&vault, &id).unwrap();
        assert_eq!(nach_flush.eintraege.len(), 1);
        assert!(!nach_flush.eintraege[0].ausstehend);
        assert_eq!(nach_flush.eintraege[0].id, "idem-key-42");
    }

    #[test]
    fn auto_kontext_redaktiert_alle_secrets_und_private_pfade() {
        let vault_root = Path::new("/home/alice/Privat/MeinVault");
        let eingabe = AutoKontextEingabe {
            ansicht: "lernen /home/alice/geheim".into(),
            fenster: Some("1280x800".into()),
            inspektor_traces: vec![
                "req Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefgh1234".into(),
                "openai key sk-proj-1234567890abcdef and ghp_1234567890abcdef1234".into(),
                "google AIzaSyD12345678901234567890123456789".into(),
                "query token=supergeheim123&api_key=nochgeheimer456".into(),
                "win C:\\Users\\Bob\\Documents\\secret.txt and mac /Users/carol/vault".into(),
                "vault /home/alice/Privat/MeinVault/notizen/a.md".into(),
            ],
        };

        let ctx = baue_auto_kontext(&eingabe, "0.8.61", Some(vault_root));
        assert!(ctx.redaktiert);
        assert_eq!(ctx.app_version, "0.8.61");
        assert_eq!(ctx.fenster.as_deref(), Some("1280x800"));

        let alles = format!("{}\n{}", ctx.ansicht, ctx.inspektor_traces.join("\n"));
        for geheim in [
            "alice",
            "Bob",
            "carol",
            "MeinVault",
            "sk-proj-1234567890abcdef",
            "ghp_1234567890abcdef1234",
            "AIzaSyD12345678901234567890123456789",
            "supergeheim123",
            "nochgeheimer456",
            "eyJhbGciOiJIUzI1NiJ9",
        ] {
            assert!(
                !alles.contains(geheim),
                "secret or private path leaked into AutoKontext: {geheim} in {alles}"
            );
        }
        assert!(alles.contains("<USER>"));
        assert!(alles.contains("<REDACTED>"));
        assert!(alles.contains("<VAULT>"));
    }

    #[test]
    fn anti_nerv_badge_zaehlt_nur_offene_rueckfragen_und_vorschauen() {
        let (_dir, vault) = test_vault();
        let id = lege_feedback_an(&vault, "Anti-Nerv-Prüfung");

        // Routine status, info, legacy answer, and abnahme MUST NEVER trigger the badge!
        feedback::feedback_beantworten(&vault, &id, FeedbackStatus::InArbeit, Some("In Arbeit"))
            .unwrap();
        fuege_status_hinzu(&vault, &id, "Build gestartet").unwrap();
        fuege_info_hinzu(&vault, &id, "Kleinigkeit angepasst").unwrap();
        fuege_abnahme_hinzu(&vault, &id, "In 0.8.62 enthalten", Some("0.8.62".into())).unwrap();

        let b0 = badge_stand(&vault).unwrap();
        assert_eq!(b0.gesamt, 0);
        assert!(!b0.hat_hinweis);
        assert!(b0.thread_ids.is_empty());

        // Adding a real `rueckfrage` -> badge increments to 1.
        let rf =
            fuege_rueckfrage_hinzu(&vault, &id, "Variante wählen?", vec!["Ja".into()]).unwrap();
        let b1 = badge_stand(&vault).unwrap();
        assert_eq!(b1.gesamt, 1);
        assert_eq!(b1.offene_rueckfragen, 1);
        assert_eq!(b1.offene_vorschauen, 0);
        assert!(b1.hat_hinweis);
        assert_eq!(b1.thread_ids, vec![id.clone()]);

        // Adding a ready A/B `vorschau` -> badge increments to 2.
        let vs = fuege_vorschau_hinzu(&vault, &id, "A oder B?", beispiel_varianten()).unwrap();
        let b2 = badge_stand(&vault).unwrap();
        assert_eq!(b2.gesamt, 2);
        assert_eq!(b2.offene_rueckfragen, 1);
        assert_eq!(b2.offene_vorschauen, 1);
        assert!(b2.hat_hinweis);

        // Answering the `rueckfrage` (even offline in queue!) immediately clears its badge count.
        antwort_absenden(
            &vault,
            NutzerAntwortEingabe {
                feedback_id: id.clone(),
                antwort_id: None,
                antwort_auf: Some(rf.id),
                aktion: NutzerAktion::Freitext,
                ausgewaehlte_option: Some("Ja".into()),
                freitext: None,
                auto_kontext: None,
            },
            "0.8.61",
            true,
        )
        .unwrap();
        let b3 = badge_stand(&vault).unwrap();
        assert_eq!(b3.gesamt, 1);
        assert_eq!(b3.offene_rueckfragen, 0);
        assert_eq!(b3.offene_vorschauen, 1);
        assert_eq!(b3.ausstehende_antworten, 1);

        // Answering the `vorschau` clears the badge completely.
        antwort_absenden(
            &vault,
            NutzerAntwortEingabe {
                feedback_id: id.clone(),
                antwort_id: None,
                antwort_auf: Some(vs.id),
                aktion: NutzerAktion::SoBauen,
                ausgewaehlte_option: Some("A".into()),
                freitext: None,
                auto_kontext: None,
            },
            "0.8.61",
            false,
        )
        .unwrap();
        let b4 = badge_stand(&vault).unwrap();
        assert_eq!(b4.gesamt, 0);
        assert!(!b4.hat_hinweis);
        assert!(b4.thread_ids.is_empty());
    }

    #[test]
    fn xss_bypass_ungequotetes_quote_und_ungeschlossenes_tag_werden_gestoppt() {
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Ungequotetes Quote".into(),
                html: Some(r#"<img src=x" onerror=alert(1)><p>OK</p><div onclick="x"#.into()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Sauber".into(),
                html: Some("<p>B</p>".into()),
                ..Default::default()
            },
        ];
        let sauber = pruefe_und_bereinige_vorschau(varianten).unwrap();
        let html = sauber[0].html.as_deref().unwrap_or("");
        assert!(!html.to_ascii_lowercase().contains("onerror"), "{html}");
        assert!(!html.to_ascii_lowercase().contains("onclick"), "{html}");
        assert!(!html.to_ascii_lowercase().contains("alert(1)"), "{html}");
        assert!(html.contains("<p>OK</p>"), "{html}");
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "event-handler"));
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "unclosed-tag"));
    }

    #[test]
    fn benannte_html_entities_fuer_javascript_und_externe_urls_werden_geblockt() {
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Entities".into(),
                html: Some(
                    concat!(
                        r#"<a href="javascript&colon;alert(1)">J1</a>"#,
                        r#"<a href="java&Tab;script&colon;alert(2)">J2</a>"#,
                        r#"<a href="javascript&colon alert(3)">J3</a>"#,
                        r#"<a href="https&colon;//evil.example/x">E1</a>"#,
                        r#"<img src="https&colon;&sol;&sol;evil.example/p.png">"#,
                        r#"<a href="javascript&amp;colon;alert(4)">J4</a>"#
                    )
                    .into(),
                ),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Sauber".into(),
                html: Some("<p>B</p>".into()),
                ..Default::default()
            },
        ];
        let sauber = pruefe_und_bereinige_vorschau(varianten).unwrap();
        let html = sauber[0].html.as_deref().unwrap_or("").to_ascii_lowercase();
        for verboten in ["javascript", "evil.example", "alert(", "href=", "src="] {
            assert!(!html.contains(verboten), "leaked {verboten} in {html}");
        }
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "javascript-uri"));
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "external-url"));
    }

    #[test]
    fn css_sanitization_stoppt_ungeschlossenes_style_kommentare_und_escapes() {
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "CSS Bypass".into(),
                html: Some(
                    "<p>Hi</p><style>@import url('https://evil.example/a.css'); .x { width: expression/*x*/(alert(1)); }".into(),
                ),
                css: Some(concat!(
                    "@\\69mport url('https://evil.example/b.css');\n",
                    "@\\69 mport 'https://evil.example/c.css';\n",
                    ".a { background: u\\72l(https://evil.example/bg.png); }\n",
                    ".b { width: expression/*kommentar*/(alert(2)); color: green; }"
                ).into()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Sauber".into(),
                css: Some(".ok { color: blue; }".into()),
                ..Default::default()
            },
        ];
        let sauber = pruefe_und_bereinige_vorschau(varianten).unwrap();
        let html = sauber[0].html.as_deref().unwrap_or("");
        let css = sauber[0].css.as_deref().unwrap_or("");
        let alles = format!("{html}\n{css}").to_ascii_lowercase();
        for verboten in ["@import", "evil.example", "expression(", "url("] {
            assert!(!alles.contains(verboten), "leaked {verboten} in {alles}");
        }
        assert!(css.contains("color: green"), "{css}");
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "unclosed-style"));
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "css-escape"));
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "css-import"));
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "css-expression"));
    }

    #[test]
    fn vierfach_verschachteltes_script_wird_per_fixpunkt_entfernt() {
        let verschachtelt =
            "<scr<scr<scr<script>ipt>alert(1)</script>ipt>alert(2)</script>ipt>alert(3)</script><p>Sicher</p>";
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Nested".into(),
                html: Some(verschachtelt.into()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Sauber".into(),
                html: Some("<p>B</p>".into()),
                ..Default::default()
            },
        ];
        let sauber = pruefe_und_bereinige_vorschau(varianten).unwrap();
        let html = sauber[0].html.as_deref().unwrap_or("").to_ascii_lowercase();
        assert!(!html.contains("<script"), "{html}");
        assert!(!html.contains("alert("), "{html}");
        assert!(html.contains("<p>sicher</p>"), "{html}");
    }

    #[test]
    fn parallele_queue_einreihen_und_flushen_verlieren_keine_antworten() {
        let (_dir, vault) = test_vault();
        let id = lege_feedback_an(&vault, "Concurrency-Test");

        let anzahl = 20usize;
        std::thread::scope(|s| {
            // Parallel enqueue threads.
            for n in 0..anzahl {
                let v = vault.clone();
                let fid = id.clone();
                s.spawn(move || {
                    queue_einreihen(
                        &v,
                        NutzerAntwortEingabe {
                            feedback_id: fid,
                            antwort_id: Some(format!("par-{n}")),
                            antwort_auf: None,
                            aktion: NutzerAktion::Freitext,
                            ausgewaehlte_option: None,
                            freitext: Some(format!("Antwort {n}")),
                            auto_kontext: None,
                        },
                        "0.8.61",
                    )
                    .unwrap();
                });
            }
            // Concurrent flush threads racing with enqueues.
            for _ in 0..6 {
                let v = vault.clone();
                s.spawn(move || {
                    let _ = queue_flushen(&v).unwrap();
                });
            }
        });

        // Final flush guarantees everything still queued lands in the thread file.
        let _ = queue_flushen(&vault).unwrap();
        assert!(queue_lesen(&vault).unwrap().is_empty());

        let thread = lade_thread(&vault, &id).unwrap();
        let ids: HashSet<String> = thread.eintraege.iter().map(|e| e.id.clone()).collect();
        assert_eq!(
            thread.eintraege.len(),
            anzahl,
            "no lost or duplicated replies"
        );
        assert_eq!(ids.len(), anzahl);
        for n in 0..anzahl {
            assert!(ids.contains(&format!("par-{n}")), "missing par-{n}");
        }
    }

    #[test]
    fn style_attribut_dekodiert_html_entities_vor_css_sanitization() {
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Style Entities".into(),
                html: Some(concat!(
                    r#"<div style="background:url&lpar;//evil.example/p.png&rpar;; color: red">1</div>"#,
                    r#"<div style="background:&#x75;rl(//evil.example/p.png); color: blue">2</div>"#,
                    r#"<div style="width:expression&lpar;alert(1)&rpar;; padding: 4px">3</div>"#
                ).into()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Sauber".into(),
                html: Some("<p>B</p>".into()),
                ..Default::default()
            },
        ];
        let sauber = pruefe_und_bereinige_vorschau(varianten).unwrap();
        let html = sauber[0].html.as_deref().unwrap_or("").to_ascii_lowercase();
        for verboten in ["evil.example", "url(", "expression(", "url&lpar;"] {
            assert!(!html.contains(verboten), "leaked {verboten} in {html}");
        }
        assert!(html.contains("color: red"), "{html}");
        assert!(html.contains("color: blue"), "{html}");
        assert!(html.contains("padding: 4px"), "{html}");
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "external-url"));
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "css-expression"));
    }

    #[test]
    fn ungeschlossene_css_url_am_eof_wird_fail_closed_entfernt() {
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Unclosed CSS URL".into(),
                css: Some(".a { color: green; background: url('https://evil.example/p.png'".into()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Unclosed Expression".into(),
                css: Some(".b { color: blue; width: expression(alert(1)".into()),
                ..Default::default()
            },
        ];
        let sauber = pruefe_und_bereinige_vorschau(varianten).unwrap();
        let css_a = sauber[0].css.as_deref().unwrap_or("").to_ascii_lowercase();
        assert!(!css_a.contains("url("), "{css_a}");
        assert!(!css_a.contains("evil.example"), "{css_a}");
        assert!(css_a.contains("color: green"), "{css_a}");
        assert!(sauber[0]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "unclosed-css-url"));

        let css_b = sauber[1].css.as_deref().unwrap_or("").to_ascii_lowercase();
        assert!(!css_b.contains("expression("), "{css_b}");
        assert!(sauber[1]
            .sanitization
            .entfernte_muster
            .iter()
            .any(|m| m == "css-expression"));
    }

    #[test]
    fn thread_enthaelt_vollen_text_und_loest_screenshot_pfad_sicher_auf() {
        let (_dir, vault) = test_vault();
        // Minimal valid 1x1 PNG
        let png: Vec<u8> = vec![
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H',
            b'D', b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, b'I', b'D', b'A', b'T', 0x08,
            0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
            0xb0, 0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
        ];
        let langer_text = "Ein sehr langer Feedback-Text der deutlich länger als sechzig Zeichen ist und im Detail-Feld vollständig sichtbar bleiben muss.\nZweite Zeile mit Details.";
        let fb = Feedback {
            text: langer_text.into(),
            screenshot: Some(png),
            kontext: Kontext {
                ansicht: "lernen".into(),
                app_version: "0.8.86".into(),
                ..Kontext::default()
            },
            ..Feedback::default()
        };
        feedback::speichere(&vault, &fb).unwrap();
        let id = feedback::feedback_liste(&vault).unwrap()[0].id.clone();

        let thread = lade_thread(&vault, &id).unwrap();
        assert_eq!(thread.text.as_deref(), Some(langer_text));
        assert_eq!(
            thread.screenshot.as_deref(),
            Some(format!("bilder/{id}.png").as_str())
        );

        let pfad = screenshot_pfad_fuer_thread(&vault, &id).unwrap().unwrap();
        assert!(pfad.is_file());
        assert!(pfad.ends_with(format!("eingang/feedback/bilder/{id}.png")));

        // Removing the local image (e.g. another synced device) returns Ok(None), never an error.
        std::fs::remove_file(&pfad).unwrap();
        assert_eq!(screenshot_pfad_fuer_thread(&vault, &id).unwrap(), None);

        // Path traversal in frontmatter screenshot field is rejected safely as Ok(None).
        let boese_id = "01JD0000000000000000000099";
        std::fs::write(
            vault
                .path("eingang/feedback")
                .join(format!("{boese_id}-boese.md")),
            format!(
                "---\nid: {boese_id}\ntyp: feedback\nschema: 1\ntitel: Boese\nscreenshot: bilder/../secret.png\n---\nText\n"
            ),
        )
        .unwrap();
        assert_eq!(screenshot_pfad_fuer_thread(&vault, boese_id).unwrap(), None);
    }

    #[test]
    fn status_abgleich_schliesst_erledigte_threads_im_frontmatter_und_beim_lesen() {
        let (_dir, vault) = test_vault();
        let id = lege_feedback_an(&vault, "Alte Baustelle");
        let ab =
            fuege_abnahme_hinzu(&vault, &id, "Bitte nachtesten", Some("0.8.86".into())).unwrap();

        // Answering "Passt" persists status: erledigt in the Markdown file and thread view.
        antwort_absenden(
            &vault,
            NutzerAntwortEingabe {
                feedback_id: id.clone(),
                antwort_id: None,
                antwort_auf: Some(ab.id),
                aktion: NutzerAktion::AbnahmePasst,
                ausgewaehlte_option: None,
                freitext: None,
                auto_kontext: None,
            },
            "0.8.86",
            false,
        )
        .unwrap();

        let thread = lade_thread(&vault, &id).unwrap();
        assert_eq!(thread.status, FeedbackStatus::Erledigt);
        let eintrag = feedback::feedback_liste(&vault)
            .unwrap()
            .into_iter()
            .find(|e| e.id == id)
            .unwrap();
        assert_eq!(eintrag.status, FeedbackStatus::Erledigt);

        // Offline "Erledigt / Verwerfen" immediately reconciles as Erledigt on read even before flush.
        let id2 = lege_feedback_an(&vault, "Verwerfen offline");
        let rf = fuege_rueckfrage_hinzu(&vault, &id2, "Noch nötig?", vec!["Nein".into()]).unwrap();
        antwort_absenden(
            &vault,
            NutzerAntwortEingabe {
                feedback_id: id2.clone(),
                antwort_id: None,
                antwort_auf: Some(rf.id),
                aktion: NutzerAktion::ErledigtVerwerfen,
                ausgewaehlte_option: None,
                freitext: None,
                auto_kontext: None,
            },
            "0.8.86",
            true,
        )
        .unwrap();

        let thread2 = lade_thread(&vault, &id2).unwrap();
        assert_eq!(thread2.status, FeedbackStatus::Erledigt);
        assert!(!thread2.benoetigt_aufmerksamkeit);
    }
}
