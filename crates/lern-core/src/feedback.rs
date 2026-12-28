//! Feedback from the learner, written to `eingang/feedback/` (see `docs/FORMAT.md`).
//! Feedback costs the learner one sentence: everything else is attached by the app,
//! so this module only turns text plus context into one atomic file. A screenshot of the
//! window goes next to it as `<id>.png`; with marks drawn in, the clean original is `<id>-roh.png`.
//! The learner's own pictures are `<id>-anhang-<n>.<endung>` (see [`bild`]).

mod bild;

use std::path::{Path, PathBuf};

use chrono::{Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};

use crate::atomic::{write_atomic, write_json};
use crate::error::{Error, Result};
use crate::frontmatter::{self, Document};
use crate::ideen::bereinige;
use crate::slug::file_name;
use crate::vault::LOCAL_DIR;
use crate::{Id, Vault};

pub use bild::{
    lies_bilddatei, pruefe_anhang, Bildart, ANHAENGE_MAX, ANHANG_MAX_BREITE, ANHANG_MAX_BYTES,
    ANHANG_ROH_MAX_BYTES,
};

const FOLDER: &str = "eingang/feedback";
/// Characters of the text used as title (and thus as slug).
const TITLE_LEN: usize = 60;
/// Device name when the vault has none yet; feedback must never fail because of that.
const UNKNOWN_DEVICE: &str = "unbekannt";
/// Screenshots live in a subfolder that the vault's `.gitignore` excludes (FORMAT.md rule 9:
/// no binaries in Git). They stay on the device that took them; the Markdown file syncs.
const BILDER: &str = "bilder";
/// The line this module keeps in the vault's `.gitignore` when screenshot sync is off (default).
pub const BILDER_IGNORE: &str = "eingang/feedback/bilder/";
/// Always ignored even when screenshot sync is opted in: raw originals never belong in Git.
pub const BILDER_ROH_IGNORE: &str = "eingang/feedback/bilder/*-roh.png";
/// Hard total limit for synced feedback images so the private vault repository cannot fill up.
pub const BILDER_SYNC_GESAMT_MAX_BYTES: u64 = 10 * 1024 * 1024;
/// Device-local opt-in flag in `.lern/` (never synced).
const BILDER_SYNC_DATEI: &str = "feedback-sync.json";
const BILDER_SYNC_BLOCK_START: &str = "# brainfog:feedback-bilder-sync";
const BILDER_SYNC_BLOCK_ENDE: &str = "# /brainfog:feedback-bilder-sync";
/// A screenshot is a hint for the reader, not an archive: the app scales it down.
pub const SCREENSHOT_MAX_BYTES: usize = 400 * 1024;
pub const SCREENSHOT_MAX_BREITE: u32 = 1280;
/// More marks than this are a review, not a feedback; the rest is dropped.
pub const MARKIERUNGEN_MAX: usize = 30;
const KOMMENTAR_MAX: usize = 1000;
const BESCHRIFTUNG_MAX: usize = 120;
const ZITAT_MAX: usize = 500;
const ZIEL_MAX: usize = 300;
const HINWEIS_MAX: usize = 300;
const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

/// What kind of feedback it is, one click in the dialog. Helps the lead turn it into a task.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "FeedbackArt.ts", rename = "FeedbackArt")
)]
pub enum Art {
    /// Something is broken.
    Fehler,
    /// A wish or a new function.
    Wunsch,
    /// Looks wrong: spacing, colors, alignment.
    Aussehen,
    /// The learning content is wrong or unclear.
    Inhalt,
}

impl Art {
    pub fn as_str(self) -> &'static str {
        match self {
            Art::Fehler => "fehler",
            Art::Wunsch => "wunsch",
            Art::Aussehen => "aussehen",
            Art::Inhalt => "inhalt",
        }
    }
}

/// A rectangle in CSS pixels of the window (viewport), origin top left.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "FeedbackRahmen.ts", rename = "FeedbackRahmen")
)]
pub struct Rahmen {
    pub x: i32,
    pub y: i32,
    pub b: i32,
    pub h: i32,
}

/// One place in the window the learner pointed at, with its own comment (like comments on
/// an artifact). `nr` is the number drawn into the screenshot.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackMarkierung.ts",
        rename = "FeedbackMarkierung"
    )
)]
pub struct Markierung {
    pub nr: u32,
    /// The comment for this place.
    #[serde(default)]
    pub text: String,
    /// Stable CSS selector of the element (data attributes first); absent for a free frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ziel: Option<String>,
    /// Visible text of the element, cut short.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub beschriftung: Option<String>,
    /// The selected text, when the mark came from a text selection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub zitat: Option<String>,
    pub rahmen: Rahmen,
}

/// Where the learner was when writing the feedback. The app fills it in; `ansicht`
/// and `app_version` are always known, the rest only inside a lesson.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Kontext {
    pub ansicht: String,
    pub lektion: Option<String>,
    pub schritt: Option<String>,
    pub stufe: Option<String>,
    pub letzte_eingabe: Option<String>,
    pub app_version: String,
    /// Window size in CSS pixels, e.g. `1280x800`.
    pub fenster: Option<String>,
    /// Theme and color world, e.g. `dunkel graphit`.
    pub darstellung: Option<String>,
    /// Set by the shell, not the page, e.g. `windows x86_64`.
    pub betriebssystem: Option<String>,
    /// A comment on a feature of the former `features.json` (removed 12. 12. 2026): its id, and
    /// the id of one of its points. Kept so older feedback still reads.
    pub feature: Option<String>,
    pub unterpunkt: Option<String>,
    /// Feedback on a novelty from Bau › Neuerungen: its `id` in `app/src/neu/neuigkeiten.ts`.
    pub neuerung: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Feedback {
    pub text: String,
    /// One click in the UI: the problem blocks learning, so it is handled first.
    pub sperrt_lernen: bool,
    pub kontext: Kontext,
    pub art: Option<Art>,
    /// PNG of the window as the reader should see it (marks drawn in, if any).
    pub screenshot: Option<Vec<u8>>,
    /// The same PNG without drawn marks; only kept next to a valid `screenshot`.
    pub screenshot_roh: Option<Vec<u8>>,
    /// Why the screenshot is missing or incomplete (e.g. applet frames stay empty).
    pub screenshot_hinweis: Option<String>,
    pub markierungen: Vec<Markierung>,
    /// The learner's own pictures. A picture that does not pass only costs itself, with a hint.
    pub anhaenge: Vec<Vec<u8>>,
    /// Voice feedback (SF1): raw transcript plus trace, written as `quelle: sprache` with the
    /// sections "Transkript" and "Spur". No AI in the app; the lead splits it when fetching.
    pub sprache: Option<Sprachaufnahme>,
    /// Opt-in flag: true when marked for public sharing (written as `extern: true` in frontmatter).
    /// False by default so local/private feedback stays unchanged.
    pub ist_extern: bool,
    /// The learner explicitly wants an answer or an A/B/C preview from the lead (#3118);
    /// without it the lead decides. Written as `rueckmeldung_gewuenscht: true`, omitted if false.
    pub rueckmeldung_gewuenscht: bool,
}

/// Longest voice feedback in seconds: the app stops by itself after 30 minutes.
pub const SPRACHE_MAX_SEK: u32 = 30 * 60;
/// Characters of transcript kept. 30 minutes of free speech are about 30 000; the rest is cut
/// so a stuck recognizer cannot write a file nobody can read.
pub const TRANSKRIPT_MAX: usize = 100_000;
/// Lines of trace kept; a click every two seconds for 30 minutes is 900.
pub const SPUR_MAX: usize = 2000;
const SPUR_ZEILE_MAX: usize = 300;

/// One piece of a voice feedback: seconds since the start and what was said or happened.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeedbackZeitstueck.ts",
        rename = "FeedbackZeitstueck"
    )
)]
pub struct Zeitstueck {
    pub sek: u32,
    pub text: String,
}

/// A voice feedback as the app hands it over: transcript pieces and the trace (view changes,
/// clicks, tutor voice, console errors), each with its second since the start.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "FeedbackSprache.ts", rename = "FeedbackSprache")
)]
pub struct Sprachaufnahme {
    pub dauer_sek: u32,
    pub transkript: Vec<Zeitstueck>,
    pub spur: Vec<Zeitstueck>,
}

/// `mm:ss`; 30 minutes are `30:00`.
fn zeitmarke(sek: u32) -> String {
    format!("{:02}:{:02}", sek / 60, sek % 60)
}

fn eine_zeile(text: &str) -> String {
    bereinige(text)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// The sections "Transkript" and "Spur" (docs/format/feedback.md). A transcript without a
/// single word is no feedback: the trace alone says nothing about what was wrong.
fn sprache_abschnitte(s: &Sprachaufnahme) -> Result<String> {
    let mut rest = TRANSKRIPT_MAX;
    let mut transkript = Vec::new();
    for stueck in &s.transkript {
        let text = eine_zeile(&stueck.text);
        if text.is_empty() {
            continue;
        }
        if rest == 0 {
            transkript.push("[…] Rest weggelassen, Transkript zu lang.".to_string());
            break;
        }
        let text = kuerze(&text, rest);
        rest = rest.saturating_sub(text.chars().count());
        transkript.push(format!("[{}] {text}", zeitmarke(stueck.sek)));
    }
    if transkript.is_empty() {
        return Err(Error::EmptyFeedback);
    }
    let mut out = format!("## Transkript\n\n{}\n", transkript.join("\n\n"));
    let mut spur: Vec<String> = s
        .spur
        .iter()
        .take(SPUR_MAX)
        .map(|z| (z.sek, kuerze(&eine_zeile(&z.text), SPUR_ZEILE_MAX)))
        .filter(|(_, t)| !t.is_empty())
        .map(|(sek, t)| format!("- [{}] {t}", zeitmarke(sek)))
        .collect();
    if s.spur.len() > SPUR_MAX {
        spur.push(format!(
            "- {} weitere Einträge weggelassen.",
            s.spur.len() - SPUR_MAX
        ));
    }
    if !spur.is_empty() {
        out.push_str(&format!("\n## Spur\n\n{}\n", spur.join("\n")));
    }
    Ok(out)
}

/// Writes the feedback as `eingang/feedback/<id>-<slug>.md` (plus `bilder/<id>.png` and
/// `bilder/<id>-roh.png` when there is a screenshot) and returns the path of the Markdown file.
pub fn speichere(vault: &Vault, fb: &Feedback) -> Result<PathBuf> {
    speichere_als(vault, fb, Id::new())
}

/// The id is a parameter only so tests can make the Markdown write fail on purpose.
fn speichere_als(vault: &Vault, fb: &Feedback, id: Id) -> Result<PathBuf> {
    let markierungen = bereinige_markierungen(&fb.markierungen);
    let text = bereinige(&fb.text);
    let mut text = text.trim().to_string();
    if text.is_empty() {
        // Marks alone are a feedback too: their comments become the text.
        text = markierungen
            .iter()
            .filter(|m| !m.text.is_empty())
            .map(|m| format!("{}. {}", m.nr, m.text))
            .collect::<Vec<_>>()
            .join("\n");
    }
    let hat_bild = fb.screenshot.is_some() || !fb.anhaenge.is_empty();
    if text.is_empty() && !hat_bild {
        return Err(Error::EmptyFeedback);
    }
    let sprache = fb.sprache.as_ref().map(sprache_abschnitte).transpose()?;

    // Only the app's own diagnostics may lead an image-only report; a user heading stays the title.
    let nur_diagnose = ["## Debug", "## Konsolenfehler"]
        .iter()
        .any(|k| text.starts_with(k));
    let titel = if text.is_empty() || (hat_bild && nur_diagnose) {
        if !fb.anhaenge.is_empty() {
            "Bild-Feedback".to_string()
        } else {
            "Screenshot-Feedback".to_string()
        }
    } else {
        titel_aus(&text)
    };
    let mut doc = Document::new(id, "feedback", &titel);
    doc.set(
        "erstellt",
        Local::now()
            .fixed_offset()
            .to_rfc3339_opts(SecondsFormat::Secs, false),
    );
    doc.set(
        "geraet",
        // An unreadable device file must not cost the learner their feedback.
        vault
            .device()
            .ok()
            .flatten()
            .unwrap_or_else(|| UNKNOWN_DEVICE.into()),
    );
    doc.set(
        "sperrt_lernen",
        if fb.sperrt_lernen { "ja" } else { "nein" },
    );
    if let Some(art) = fb.art {
        doc.set("art", art.as_str());
    }
    if sprache.is_some() {
        doc.set("quelle", "sprache");
    }
    if fb.ist_extern {
        doc.set("extern", true);
    }
    if fb.rueckmeldung_gewuenscht {
        doc.set("rueckmeldung_gewuenscht", true);
    }

    let k = &fb.kontext;
    doc.set("ansicht", bereinige(&k.ansicht));
    for (key, value) in [
        ("lektion", &k.lektion),
        ("schritt", &k.schritt),
        ("stufe", &k.stufe),
        ("letzte_eingabe", &k.letzte_eingabe),
        ("feature", &k.feature),
        ("unterpunkt", &k.unterpunkt),
        ("neuerung", &k.neuerung),
    ] {
        let v = value.as_deref().map(bereinige).unwrap_or_default();
        if !v.is_empty() {
            doc.set(key, v);
        }
    }
    doc.set("app_version", bereinige(&k.app_version));
    for (key, value) in [
        ("fenster", &k.fenster),
        ("darstellung", &k.darstellung),
        ("betriebssystem", &k.betriebssystem),
    ] {
        let v = value
            .as_deref()
            .map(|s| kuerze(bereinige(s).trim(), HINWEIS_MAX))
            .unwrap_or_default();
        if !v.is_empty() {
            doc.set(key, v);
        }
    }

    let ordner = vault.path(FOLDER);
    let mut hinweise: Vec<String> = fb
        .screenshot_hinweis
        .as_deref()
        .map(|h| kuerze(bereinige(h).trim(), HINWEIS_MAX))
        .filter(|h| !h.is_empty())
        .into_iter()
        .collect();
    // Images first, the Markdown file last: the file never names an image that is not there.
    let mut bilder = Vec::new();
    let bilder_ordner = ordner.join(BILDER);
    if let Some(png) = &fb.screenshot {
        let name = format!("{id}.png");
        // Excluded from Git before the first image exists, so a sync never picks one up.
        let geschrieben = sichere_ignore(vault)
            .map_err(|e| format!(".gitignore nicht schreibbar ({e})"))
            .and_then(|()| schreibe_png(&bilder_ordner.join(&name), png));
        match geschrieben {
            Ok(()) => {
                doc.set("screenshot", format!("{BILDER}/{name}"));
                bilder.push(bilder_ordner.join(&name));
                if let Some(roh) = &fb.screenshot_roh {
                    let name = format!("{id}-roh.png");
                    match schreibe_png(&bilder_ordner.join(&name), roh) {
                        Ok(()) => {
                            doc.set("screenshot_roh", format!("{BILDER}/{name}"));
                            bilder.push(bilder_ordner.join(&name));
                        }
                        Err(grund) => {
                            hinweise.push(format!("Original ohne Markierungen fehlt: {grund}."))
                        }
                    }
                }
            }
            // The learner's sentence matters more than the picture: save it without.
            Err(grund) => hinweise.push(format!("Screenshot nicht gespeichert: {grund}.")),
        }
    }
    if !hinweise.is_empty() {
        doc.set("screenshot_hinweis", hinweise.join(" "));
    }
    let (mut anhaenge, anhang_hinweise) = schreibe_anhaenge(vault, &id, &fb.anhaenge, &mut bilder);
    if !bilder.is_empty() && bilder_sync_an(vault) {
        // Refresh `.gitignore` now that new files are on disk so >400 KB attachments or files
        // exceeding the 10 MB folder cap are excluded before any sync can pick them up.
        if let Err(e) = sichere_ignore(vault) {
            // Fail closed: remove newly written images so no unignored >400 KB / >10 MB file stays.
            for bild in bilder.drain(..) {
                let _ = crate::atomic::remove_file(&bild);
            }
            doc.meta.remove("screenshot");
            doc.meta.remove("screenshot_roh");
            anhaenge.clear();
            hinweise.push(format!(
                "Bilder nicht gespeichert: .gitignore nicht aktualisiert ({e})."
            ));
            doc.set("screenshot_hinweis", hinweise.join(" "));
        }
    }
    if !anhaenge.is_empty() {
        doc.set(
            "anhaenge",
            Value::Sequence(anhaenge.into_iter().map(Value::String).collect()),
        );
    }
    if !anhang_hinweise.is_empty() {
        doc.set("anhaenge_hinweis", anhang_hinweise.join(" "));
    }
    if !markierungen.is_empty() {
        doc.set("markierungen", markierungen_yaml(&markierungen));
    }
    doc.body = match &sprache {
        Some(abschnitte) if text.is_empty() => abschnitte.clone(),
        Some(abschnitte) => format!("{text}\n\n{abschnitte}"),
        None if text.is_empty() => String::new(),
        None => format!("{text}\n"),
    };

    let path = ordner.join(file_name(&id, &titel));
    // Atomic, so a crash or a sync tool never sees half a feedback file.
    if let Err(e) = frontmatter::write(&path, &doc) {
        // No orphaned images without the file that explains them.
        for bild in bilder {
            let _ = crate::atomic::remove_file(&bild);
        }
        return Err(e);
    }
    Ok(path)
}

/// Writes the learner's own pictures next to the screenshot and adds each path to `bilder`, so a
/// failed Markdown write takes them back. Returns the frontmatter entries and the reasons for
/// what is missing. `n` stays the position in the dialog, so a hint names the right picture.
fn schreibe_anhaenge(
    vault: &Vault,
    id: &Id,
    alle: &[Vec<u8>],
    bilder: &mut Vec<PathBuf>,
) -> (Vec<String>, Vec<String>) {
    let mut pfade = Vec::new();
    let mut hinweise = Vec::new();
    if alle.is_empty() {
        return (pfade, hinweise);
    }
    // Also without a screenshot: the tick for it may be off.
    if let Err(e) = sichere_ignore(vault) {
        hinweise.push(format!(
            "Eigene Bilder nicht gespeichert: .gitignore nicht schreibbar ({e})."
        ));
        return (pfade, hinweise);
    }
    let ordner = vault.path(FOLDER).join(BILDER);
    for (bytes, n) in alle.iter().take(ANHAENGE_MAX).zip(1..) {
        let geschrieben = pruefe_anhang(bytes).and_then(|art| {
            let name = format!("{id}-anhang-{n}.{}", art.endung());
            write_atomic(&ordner.join(&name), bytes)
                .map(|()| name)
                .map_err(|e| e.to_string())
        });
        match geschrieben {
            Ok(name) => {
                pfade.push(format!("{BILDER}/{name}"));
                bilder.push(ordner.join(name));
            }
            Err(grund) => hinweise.push(format!("Bild {n} nicht gespeichert: {grund}.")),
        }
    }
    if alle.len() > ANHAENGE_MAX {
        hinweise.push(format!(
            "{} Bilder weggelassen, höchstens {ANHAENGE_MAX}.",
            alle.len() - ANHAENGE_MAX
        ));
    }
    (pfade, hinweise)
}

#[derive(Debug, Default, Deserialize, Serialize)]
struct BilderSyncDatei {
    bilder_sync: Option<bool>,
}

/// Opt-in switch (default `false`): whether compressed feedback screenshots (up to
/// [`SCREENSHOT_MAX_BYTES`] each, [`BILDER_SYNC_GESAMT_MAX_BYTES`] total) may sync in the
/// learner's own private vault repository. Stored in `.lern/` (never synced).
pub fn bilder_sync_an(vault: &Vault) -> bool {
    std::fs::read_to_string(vault.root().join(LOCAL_DIR).join(BILDER_SYNC_DATEI))
        .ok()
        .and_then(|t| serde_json::from_str::<BilderSyncDatei>(&t).ok())
        .and_then(|d| d.bilder_sync)
        .unwrap_or(false)
}

/// Persists the opt-in switch and immediately updates the vault's `.gitignore`.
pub fn bilder_sync_setzen(vault: &Vault, an: bool) -> Result<()> {
    write_json(
        &vault.root().join(LOCAL_DIR).join(BILDER_SYNC_DATEI),
        &BilderSyncDatei {
            bilder_sync: Some(an),
        },
    )?;
    sichere_ignore(vault)
}

fn ist_bilder_ignore_zeile(zeile: &str) -> bool {
    let gesucht = BILDER_IGNORE.trim_end_matches('/');
    zeile.trim().trim_start_matches('/').trim_end_matches('/') == gesucht
}

fn entferne_sync_block(alt: &str) -> (String, bool) {
    let mut out = Vec::new();
    let mut im_block = false;
    let mut geaendert = false;
    for zeile in alt.lines() {
        let t = zeile.trim();
        if t == BILDER_SYNC_BLOCK_START {
            im_block = true;
            geaendert = true;
            continue;
        }
        if im_block {
            if t == BILDER_SYNC_BLOCK_ENDE {
                im_block = false;
            }
            continue;
        }
        out.push(zeile);
    }
    if !geaendert {
        return (alt.to_string(), false);
    }
    let mut text = out.join("\n");
    if !text.is_empty() && alt.ends_with('\n') {
        text.push('\n');
    }
    (text, true)
}

/// Escapes glob and `.gitignore` metacharacters in a single filename so Git matches it literally.
fn escape_gitignore_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for ch in name.chars() {
        if matches!(ch, '\\' | '[' | ']' | '*' | '?' | '#' | '!') {
            out.push('\\');
        }
        out.push(ch);
    }
    if out.ends_with(' ') {
        let trimmed = out.trim_end_matches(' ').len();
        let spaces = out.len() - trimmed;
        out.truncate(trimmed);
        for _ in 0..spaces {
            out.push_str("\\ ");
        }
    }
    out
}

/// Lists every file in `eingang/feedback/bilder/` that must stay out of Git even when screenshot
/// sync is enabled: non-regular entries, files over `SCREENSHOT_MAX_BYTES`, and files that would
/// push the synced folder total past `BILDER_SYNC_GESAMT_MAX_BYTES`. `*-roh.png` is skipped here
/// because [`BILDER_ROH_IGNORE`] already blocks it unconditionally.
fn gesperrte_bilder(vault: &Vault) -> Result<Vec<String>> {
    let ordner = vault.path(FOLDER).join(BILDER);
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(crate::error::io(ordner)(e)),
    };
    let mut namen: Vec<(String, PathBuf)> = Vec::new();
    for entry in eintraege {
        let entry = entry.map_err(crate::error::io(&ordner))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        namen.push((name, entry.path()));
    }
    // Deterministic chronological order (ULID prefixes sort oldest-first) so already-synced files
    // stay within budget and newer files beyond the cap are ignored.
    namen.sort_by(|a, b| a.0.cmp(&b.0));

    let mut gesamt: u64 = 0;
    let mut gesperrt = Vec::new();
    for (name, pfad) in namen {
        if name.contains(['\n', '\r']) {
            // Fail closed: line breaks in a filename could inject arbitrary `.gitignore` rules.
            return Ok(vec![BILDER_IGNORE.to_string()]);
        }
        if name.ends_with("-roh.png") {
            continue;
        }
        let eintrag = || format!("{FOLDER}/{BILDER}/{}", escape_gitignore_name(&name));
        let meta = match std::fs::symlink_metadata(&pfad) {
            Ok(m) => m,
            Err(_) => {
                gesperrt.push(eintrag());
                continue;
            }
        };
        if !meta.file_type().is_file() {
            gesperrt.push(eintrag());
            continue;
        }
        let groesse = meta.len();
        if groesse > SCREENSHOT_MAX_BYTES as u64
            || gesamt.saturating_add(groesse) > BILDER_SYNC_GESAMT_MAX_BYTES
        {
            gesperrt.push(eintrag());
        } else {
            gesamt += groesse;
        }
    }
    Ok(gesperrt)
}

/// Keeps the vault's `.gitignore` in line with [`bilder_sync_an`].
/// - Default (OFF): ensures [`BILDER_IGNORE`] is present, leaving all other lines untouched.
/// - Opted in (ON): removes [`BILDER_IGNORE`] and maintains a managed block that always ignores
///   [`BILDER_ROH_IGNORE`], any file over [`SCREENSHOT_MAX_BYTES`], and anything past the
///   [`BILDER_SYNC_GESAMT_MAX_BYTES`] folder cap.
///
/// Idempotent and written atomically like every vault file.
pub fn sichere_ignore(vault: &Vault) -> Result<()> {
    let pfad = vault.root().join(".gitignore");
    let alt = match std::fs::read_to_string(&pfad) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(crate::error::io(pfad.clone())(e)),
    };

    if !bilder_sync_an(vault) {
        let (ohne_block, geaendert) = entferne_sync_block(&alt);
        let da = ohne_block.lines().any(ist_bilder_ignore_zeile);
        if da && !geaendert {
            return Ok(());
        }
        let mut neu = ohne_block;
        if !da {
            if !neu.is_empty() && !neu.ends_with('\n') {
                neu.push('\n');
            }
            neu.push_str(BILDER_IGNORE);
            neu.push('\n');
        }
        return write_atomic(&pfad, neu.as_bytes());
    }

    let (ohne_block, _) = entferne_sync_block(&alt);
    let mut zeilen: Vec<&str> = ohne_block
        .lines()
        .filter(|l| !ist_bilder_ignore_zeile(l))
        .collect();
    let gesperrt = gesperrte_bilder(vault)?;
    zeilen.push(BILDER_SYNC_BLOCK_START);
    zeilen.push(BILDER_ROH_IGNORE);
    for eintrag in &gesperrt {
        zeilen.push(eintrag);
    }
    zeilen.push(BILDER_SYNC_BLOCK_ENDE);
    let mut neu = zeilen.join("\n");
    neu.push('\n');
    if neu == alt {
        return Ok(());
    }
    write_atomic(&pfad, neu.as_bytes())
}

/// Checks the bytes, then writes them atomically. The error is a German reason for
/// `screenshot_hinweis`, never a failure of the whole feedback.
fn schreibe_png(path: &Path, png: &[u8]) -> std::result::Result<(), String> {
    pruefe_png(png)?;
    write_atomic(path, png).map_err(|e| e.to_string())
}

/// A PNG of at most `SCREENSHOT_MAX_BYTES` and `SCREENSHOT_MAX_BREITE` pixels width.
pub fn pruefe_png(png: &[u8]) -> std::result::Result<(), String> {
    if png.len() > SCREENSHOT_MAX_BYTES {
        return Err(format!(
            "zu groß ({} KB, höchstens {} KB)",
            png.len() / 1024,
            SCREENSHOT_MAX_BYTES / 1024
        ));
    }
    let breite = crate::bruecke::png_groesse(png)
        .map(|(b, _)| b)
        .ok_or("kein PNG")?;
    if breite == 0 || breite > SCREENSHOT_MAX_BREITE {
        return Err(format!(
            "{breite} px breit, höchstens {SCREENSHOT_MAX_BREITE} px"
        ));
    }
    Ok(())
}

/// How far the lead has got with a feedback. The lead writes it into the file later; a file
/// without it (or with a value the app does not know) counts as `neu`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeedbackStatus.ts"))]
pub enum FeedbackStatus {
    #[default]
    Neu,
    Geplant,
    InArbeit,
    Erledigt,
    Verworfen,
}

impl FeedbackStatus {
    /// Unknown words stay `None`, so the caller decides; the list treats them as `neu`.
    pub fn aus_text(text: &str) -> Option<Self> {
        match text.trim() {
            "neu" => Some(Self::Neu),
            "geplant" => Some(Self::Geplant),
            "in-arbeit" => Some(Self::InArbeit),
            "erledigt" => Some(Self::Erledigt),
            "verworfen" => Some(Self::Verworfen),
            _ => None,
        }
    }

    /// Done with: the app moves these into the archive.
    pub fn abgeschlossen(self) -> bool {
        matches!(self, Self::Erledigt | Self::Verworfen)
    }

    /// The word as it stands in the file.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Neu => "neu",
            Self::Geplant => "geplant",
            Self::InArbeit => "in-arbeit",
            Self::Erledigt => "erledigt",
            Self::Verworfen => "verworfen",
        }
    }
}

/// One feedback as the settings list it ("Meine Feedbacks"). Read only: the app never
/// changes these files after writing them.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeedbackEintrag.ts"))]
pub struct FeedbackEintrag {
    pub id: String,
    pub titel: String,
    pub art: Option<Art>,
    /// ISO with offset, as written; `None` if missing.
    pub erstellt: Option<String>,
    pub ansicht: Option<String>,
    pub status: FeedbackStatus,
    /// Answer of the lead, free text.
    pub antwort: Option<String>,
    /// When the lead answered (ISO date or date and time), as written.
    pub antwort_am: Option<String>,
    /// Id in the former `features.json` when this is a comment on a feature, and the point's id.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub feature: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub unterpunkt: Option<String>,
    /// Id of the novelty (Bau › Neuerungen) this feedback is about.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub neuerung: Option<String>,
    /// The whole body text, when non-empty.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text: Option<String>,
    // Relative path to the attached screenshot under `eingang/feedback/` (e.g. `bilder/<id>.png`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub screenshot: Option<String>,
    /// True when marked for public sharing (`extern: true`). Absent or false means private/local.
    #[serde(rename = "extern", skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(rename = "extern", as = "Option<bool>", optional))]
    pub ist_extern: bool,
    /// True when the learner asked for an answer or A/B/C preview (`rueckmeldung_gewuenscht: true`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub rueckmeldung_gewuenscht: bool,
}

/// Reads the feedback status from frontmatter, handling case differences, common closed/done
/// synonyms, and explicit `erledigt: true` / `geschlossen: true` flags so already-finished
/// entries in `eingang/feedback/` do not stay stuck as `neu`.
fn status_aus_frontmatter(doc: &Document) -> FeedbackStatus {
    if let Some(raw) = doc.get_str("status") {
        let norm = raw.trim().to_ascii_lowercase();
        if let Some(s) = FeedbackStatus::aus_text(&norm) {
            return s;
        }
        match norm.as_str() {
            "in_arbeit" | "in arbeit" | "in-progress" | "in_progress" => {
                return FeedbackStatus::InArbeit;
            }
            "geschlossen" | "closed" | "done" | "fertig" | "umgesetzt" | "behoben" | "gebaut"
            | "abgehakt" | "archiv" | "archiviert" => {
                return FeedbackStatus::Erledigt;
            }
            "abgelehnt" | "wontfix" | "duplikat" | "duplicate" => {
                return FeedbackStatus::Verworfen;
            }
            _ => {}
        }
    }
    if doc.meta.get("erledigt").and_then(Value::as_bool) == Some(true)
        || doc.meta.get("geschlossen").and_then(Value::as_bool) == Some(true)
    {
        return FeedbackStatus::Erledigt;
    }
    FeedbackStatus::Neu
}

/// All feedback files in `eingang/feedback/`, newest first (by `erstellt`, then id). A missing
/// folder is an empty list. Files that are not readable or not of type `feedback` are skipped:
/// one broken file must not hide the others.
pub fn feedback_liste(vault: &Vault) -> Result<Vec<FeedbackEintrag>> {
    let ordner = vault.path(FOLDER);
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(crate::error::io(ordner.clone())(e)),
    };
    let mut liste: Vec<FeedbackEintrag> = eintraege
        .filter_map(|e| e.ok().map(|e| e.path()))
        // A symlink could show a file from outside the vault; only real files count.
        .filter(|p| echte_datei(p) && p.extension().is_some_and(|x| x == "md"))
        .filter_map(|p| eintrag_aus(&p))
        .collect();
    liste.sort_by(|a, b| b.erstellt.cmp(&a.erstellt).then_with(|| b.id.cmp(&a.id)));
    Ok(liste)
}

fn eintrag_aus(pfad: &Path) -> Option<FeedbackEintrag> {
    let doc = frontmatter::read(pfad).ok()?;
    if doc.get_str("typ") != Some("feedback") {
        return None;
    }
    let text = |key: &str| {
        doc.get_str(key)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    let id = text("id").or_else(|| {
        pfad.file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.split('-').next().unwrap_or(s).to_string())
    })?;
    let titel = text("titel").unwrap_or_else(|| titel_aus(&doc.body));
    let art = doc.get_str("art").and_then(|a| match a.trim() {
        "fehler" => Some(Art::Fehler),
        "wunsch" => Some(Art::Wunsch),
        "aussehen" => Some(Art::Aussehen),
        "inhalt" => Some(Art::Inhalt),
        _ => None,
    });
    let status = status_aus_frontmatter(&doc);
    let body = doc.body.trim();
    Some(FeedbackEintrag {
        id,
        titel,
        art,
        erstellt: text("erstellt"),
        ansicht: text("ansicht"),
        status,
        antwort: doc
            .get_str("antwort")
            .map(|a| bereinige(a).trim().to_string())
            .filter(|a| !a.is_empty()),
        antwort_am: text("antwort_am"),
        text: (!body.is_empty()).then(|| body.to_string()),
        screenshot: text("screenshot"),
        feature: text("feature"),
        unterpunkt: text("unterpunkt"),
        neuerung: text("neuerung"),
        ist_extern: doc
            .meta
            .get("extern")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        rueckmeldung_gewuenscht: doc
            .meta
            .get("rueckmeldung_gewuenscht")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

/// Longest answer of the lead, in characters.
pub const ANTWORT_MAX: usize = 4000;

/// A regular file, not a symlink to one.
fn echte_datei(pfad: &Path) -> bool {
    std::fs::symlink_metadata(pfad).is_ok_and(|m| m.is_file())
}

/// `eingang/feedback/` if both levels are real folders directly inside the vault (no symlink
/// anywhere), `None` if one is missing. Writing through a link would change a file elsewhere.
fn echter_ordner(vault: &Vault) -> Result<Option<PathBuf>> {
    let root = vault
        .root()
        .canonicalize()
        .map_err(crate::error::io(vault.root()))?;
    let mut eltern = root;
    let mut pfad = vault.root().to_path_buf();
    for teil in FOLDER.split('/') {
        pfad.push(teil);
        match std::fs::symlink_metadata(&pfad) {
            Ok(m) if m.file_type().is_symlink() => {
                return Err(Error::Rejected(format!(
                    "{} is a symbolic link; feedback is only changed in a real folder",
                    pfad.display()
                )))
            }
            Ok(m) if !m.is_dir() => {
                return Err(Error::Rejected(format!(
                    "{} is not a folder",
                    pfad.display()
                )))
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(crate::error::io(pfad.clone())(e)),
        }
        let echt = pfad
            .canonicalize()
            .map_err(crate::error::io(pfad.clone()))?;
        if echt.parent() != Some(eltern.as_path()) {
            return Err(Error::Rejected(format!(
                "{} is outside the vault",
                pfad.display()
            )));
        }
        eltern = echt;
    }
    Ok(Some(pfad))
}

/// The feedback file with this id directly in `eingang/feedback/`. The id is compared without
/// case, from the frontmatter or, failing that, from the file name. A symlink is refused, not
/// followed.
fn feedback_datei(vault: &Vault, id: &str) -> Result<PathBuf> {
    let id = id.trim();
    let nicht_da = || Error::Rejected(format!("no feedback with id {id} in {FOLDER}/"));
    if id.is_empty() {
        return Err(Error::Rejected("feedback id is empty".into()));
    }
    let ordner = echter_ordner(vault)?.ok_or_else(nicht_da)?;
    let eintraege = std::fs::read_dir(&ordner).map_err(crate::error::io(ordner.clone()))?;
    let mut pfade: Vec<PathBuf> = eintraege
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "md"))
        .collect();
    pfade.sort();
    let mut treffer = Vec::new();
    for pfad in pfade {
        let link = std::fs::symlink_metadata(&pfad).is_ok_and(|m| m.file_type().is_symlink());
        let datei_id = if link {
            // Never read through a link, the file name is enough to refuse it.
            pfad.file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.split('-').next().unwrap_or(s).to_string())
        } else if echte_datei(&pfad) {
            eintrag_aus(&pfad).map(|e| e.id)
        } else {
            None
        };
        if datei_id.is_some_and(|d| d.eq_ignore_ascii_case(id)) {
            if link {
                return Err(Error::Rejected(format!(
                    "{} is a symbolic link; feedback is only changed in a real file",
                    pfad.display()
                )));
            }
            treffer.push(pfad);
        }
    }
    match treffer.len() {
        0 => Err(nicht_da()),
        1 => Ok(treffer.remove(0)),
        n => Err(Error::Rejected(format!(
            "{n} feedback files carry the id {id}, please fix by hand"
        ))),
    }
}

/// Reads the raw frontmatter document of a feedback by ID directly from `eingang/feedback/`.
/// Symlinks are refused just like in [`feedback_beantworten`].
pub(crate) fn feedback_dokument(vault: &Vault, id: &str) -> Result<Document> {
    let pfad = feedback_datei(vault, id)?;
    frontmatter::read(&pfad)
}

/// One YAML scalar for `text`: plain or quoted on one line, a literal block (`|`) for several
/// lines. Returns the YAML and the value it reads back as.
fn yaml_text(text: &str) -> Result<(String, Value)> {
    let yaml = if text.contains('\n') {
        let mut y = String::from("|");
        for zeile in text.lines() {
            y.push('\n');
            if !zeile.is_empty() {
                y.push_str("  ");
                y.push_str(zeile);
            }
        }
        y
    } else {
        serde_yaml::to_string(&Value::String(text.to_string()))
            .map_err(|e| Error::Rejected(e.to_string()))?
            .trim_end()
            .to_string()
    };
    let gelesen: Mapping = serde_yaml::from_str(&format!("v: {yaml}\n"))
        .map_err(|e| Error::Rejected(format!("answer is not valid as YAML: {e}")))?;
    let wert = gelesen
        .get("v")
        .cloned()
        .ok_or_else(|| Error::Rejected("answer is not valid as YAML".into()))?;
    Ok((yaml, wert))
}

/// The lead's answer to a feedback: sets `status` and, with an answer, `antwort` and
/// `antwort_am` (now, ISO with offset). Only these lines change (a multi-line `antwort` is
/// replaced as a whole); every other byte of the file stays, the write is atomic. Only for
/// real files directly in `eingang/feedback/`; symlinks are refused. Returns the path and the
/// entry as the app lists it.
pub fn feedback_beantworten(
    vault: &Vault,
    id: &str,
    status: FeedbackStatus,
    antwort: Option<&str>,
) -> Result<(PathBuf, FeedbackEintrag)> {
    let (pfad, antwort) = antwort_pruefen(vault, id, antwort)?;
    let wort = |w: &str| (w.to_string(), Value::String(w.to_string()));
    let mut aenderungen = vec![("status", Some(wort(status.as_str())))];
    if let Some(a) = &antwort {
        let jetzt = Local::now()
            .fixed_offset()
            .to_rfc3339_opts(SecondsFormat::Secs, false);
        aenderungen.push(("antwort", Some(yaml_text(a)?)));
        aenderungen.push(("antwort_am", Some(yaml_text(&jetzt)?)));
    }
    crate::bearbeiten::setze_zeilen(&pfad, &aenderungen, false, true)?;
    let eintrag = eintrag_aus(&pfad)
        .ok_or_else(|| Error::Rejected(format!("{} no longer reads", pfad.display())))?;
    Ok((pfad, eintrag))
}

/// Everything [`feedback_beantworten`] checks, without writing: the file and the clean answer.
pub fn antwort_pruefen(
    vault: &Vault,
    id: &str,
    antwort: Option<&str>,
) -> Result<(PathBuf, Option<String>)> {
    let antwort = antwort
        .map(|a| bereinige(a).trim().to_string())
        .filter(|a| !a.is_empty());
    if let Some(a) = &antwort {
        if a.chars().count() > ANTWORT_MAX {
            return Err(Error::Rejected(format!(
                "answer is longer than {ANTWORT_MAX} characters"
            )));
        }
    }
    let pfad = feedback_datei(vault, id)?;
    if frontmatter::read(&pfad)?.get_str("typ") != Some("feedback") {
        return Err(Error::Rejected(format!(
            "{} is not of type feedback",
            pfad.display()
        )));
    }
    Ok((pfad, antwort))
}

/// Cleans and cuts the marks and numbers them 1..n in their order. The app numbers the same
/// way, so the numbers in the file match the ones drawn into the screenshot.
fn bereinige_markierungen(alle: &[Markierung]) -> Vec<Markierung> {
    let feld = |v: &Option<String>, max: usize| {
        v.as_deref()
            .map(|s| kuerze(bereinige(s).trim(), max))
            .filter(|s| !s.is_empty())
    };
    alle.iter()
        .take(MARKIERUNGEN_MAX)
        .zip(1u32..)
        .map(|(m, nr)| Markierung {
            nr,
            text: kuerze(bereinige(&m.text).trim(), KOMMENTAR_MAX),
            ziel: feld(&m.ziel, ZIEL_MAX),
            beschriftung: feld(&m.beschriftung, BESCHRIFTUNG_MAX),
            zitat: feld(&m.zitat, ZITAT_MAX),
            rahmen: Rahmen {
                b: m.rahmen.b.max(0),
                h: m.rahmen.h.max(0),
                ..m.rahmen
            },
        })
        .collect()
}

/// Fixed key order (`nr`, `text`, `ziel`, `beschriftung`, `zitat`, `rahmen`), so files diff well.
fn markierungen_yaml(alle: &[Markierung]) -> Value {
    let liste = alle
        .iter()
        .map(|m| {
            let mut map = Mapping::new();
            map.insert("nr".into(), u64::from(m.nr).into());
            map.insert("text".into(), m.text.clone().into());
            for (key, value) in [
                ("ziel", &m.ziel),
                ("beschriftung", &m.beschriftung),
                ("zitat", &m.zitat),
            ] {
                if let Some(v) = value {
                    map.insert(key.into(), v.clone().into());
                }
            }
            let mut r = Mapping::new();
            for (key, v) in [
                ("x", m.rahmen.x),
                ("y", m.rahmen.y),
                ("b", m.rahmen.b),
                ("h", m.rahmen.h),
            ] {
                r.insert(key.into(), i64::from(v).into());
            }
            map.insert("rahmen".into(), Value::Mapping(r));
            Value::Mapping(map)
        })
        .collect();
    Value::Sequence(liste)
}

/// Cut to `max` characters (not bytes: umlauts), with an ellipsis when cut.
fn kuerze(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut cut: String = text.chars().take(max).collect();
    cut.push('…');
    cut
}

/// First line of the text, cut to `TITLE_LEN` characters (not bytes: umlauts).
fn titel_aus(text: &str) -> String {
    let first = text.lines().next().unwrap_or_default();
    let cut: String = first.trim().chars().take(TITLE_LEN).collect();
    cut.trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_yaml::Value;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test-pc").unwrap();
        (dir, v)
    }

    fn fb(text: &str) -> Feedback {
        Feedback {
            text: text.into(),
            sperrt_lernen: false,
            kontext: Kontext {
                ansicht: "lernen".into(),
                app_version: "0.1.0".into(),
                ..Kontext::default()
            },
            ..Feedback::default()
        }
    }

    #[test]
    fn roundtrip_with_full_context() {
        let (_d, v) = vault();
        let mut f = fb("Die Lösung von Schritt 3 stimmt nicht.");
        f.sperrt_lernen = true;
        f.kontext.lektion = Some("01JC8Z5Q6V3T9X0M2K4N7R8S1A".into());
        f.kontext.schritt = Some("s-bloch".into());
        f.kontext.stufe = Some("H".into());
        f.kontext.letzte_eingabe = Some("2,5 m/s".into());

        let path = speichere(&v, &f).unwrap();
        assert!(path.starts_with(v.path("eingang").join("feedback")));
        let doc = frontmatter::read(&path).unwrap();
        let id = doc.id().unwrap();
        assert_eq!(doc.get_str("typ"), Some("feedback"));
        assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
        assert_eq!(
            doc.get_str("titel"),
            Some("Die Lösung von Schritt 3 stimmt nicht.")
        );
        assert_eq!(doc.get_str("sperrt_lernen"), Some("ja"));
        assert_eq!(doc.get_str("geraet"), Some("test-pc"));
        assert_eq!(doc.get_str("ansicht"), Some("lernen"));
        assert_eq!(doc.get_str("lektion"), Some("01JC8Z5Q6V3T9X0M2K4N7R8S1A"));
        assert_eq!(doc.get_str("schritt"), Some("s-bloch"));
        assert_eq!(doc.get_str("stufe"), Some("H"));
        assert_eq!(doc.get_str("letzte_eingabe"), Some("2,5 m/s"));
        assert_eq!(doc.get_str("app_version"), Some("0.1.0"));
        assert!(chrono::DateTime::parse_from_rfc3339(doc.get_str("erstellt").unwrap()).is_ok());
        assert_eq!(doc.body, "Die Lösung von Schritt 3 stimmt nicht.\n");
        let name = path.file_name().unwrap().to_str().unwrap();
        assert_eq!(
            name,
            format!("{id}-die-loesung-von-schritt-3-stimmt-nicht.md")
        );
    }

    #[test]
    fn optional_context_is_left_out_and_blocking_defaults_to_nein() {
        let (_d, v) = vault();
        let path = speichere(&v, &fb("Knopf zu klein")).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        assert_eq!(doc.get_str("sperrt_lernen"), Some("nein"));
        for key in ["lektion", "schritt", "stufe", "letzte_eingabe"] {
            assert!(!doc.meta.contains_key(key), "{key} should be absent");
        }
    }

    #[test]
    fn creates_folder_and_writes_one_file_per_feedback() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        assert!(!v.path("eingang").join("feedback").exists());
        let a = speichere(&v, &fb("Erstens")).unwrap();
        let b = speichere(&v, &fb("Erstens")).unwrap();
        assert_ne!(a, b);
        let n = std::fs::read_dir(v.path("eingang").join("feedback"))
            .unwrap()
            .count();
        assert_eq!(n, 2);
    }

    #[test]
    fn missing_device_does_not_fail() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let doc = frontmatter::read(&speichere(&v, &fb("x")).unwrap()).unwrap();
        assert_eq!(doc.get_str("geraet"), Some("unbekannt"));
    }

    #[test]
    fn unreadable_device_file_does_not_fail() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        // A directory where the file should be makes reading fail with a non-NotFound error.
        std::fs::create_dir_all(dir.path().join(".lern").join("geraet")).unwrap();
        assert!(v.device().is_err());
        let doc = frontmatter::read(&speichere(&v, &fb("x")).unwrap()).unwrap();
        assert_eq!(doc.get_str("geraet"), Some("unbekannt"));
    }

    #[test]
    fn lone_cr_and_control_characters_are_cleaned() {
        let (_d, v) = vault();
        let mut f = fb("Zeile eins\rZeile zwei\r\nDrei\0 mit\u{7} Tab\tund NUL\u{85}");
        f.kontext.letzte_eingabe = Some("a\0b\rc".into());
        let path = speichere(&v, &f).unwrap();
        let raw = std::fs::read(&path).unwrap();
        assert!(!raw.contains(&0));
        assert!(!raw.contains(&b'\r'));
        let doc = frontmatter::read(&path).unwrap();
        assert_eq!(doc.body, "Zeile eins\nZeile zwei\nDrei mit Tab\tund NUL\n");
        assert_eq!(doc.get_str("titel"), Some("Zeile eins"));
        assert_eq!(doc.get_str("letzte_eingabe"), Some("ab\nc"));
    }

    #[test]
    fn text_of_only_control_characters_is_empty() {
        let (_d, v) = vault();
        assert!(matches!(
            speichere(&v, &fb("\0\u{7}\r")),
            Err(Error::EmptyFeedback)
        ));
    }

    #[test]
    fn empty_text_is_an_error_and_writes_nothing() {
        let (_d, v) = vault();
        for text in ["", "   ", "\n\r\n\t"] {
            assert!(matches!(
                speichere(&v, &fb(text)),
                Err(Error::EmptyFeedback)
            ));
        }
        assert!(!v.path("eingang").join("feedback").exists());
    }

    #[test]
    fn umlauts_newlines_and_long_titles() {
        let (_d, v) = vault();
        let text =
            "Größe der Schrift ändern: äöüß µ Ω\r\n\r\nZweite Zeile mit \"Zitat\" und 'Apostroph'.";
        let doc = frontmatter::read(&speichere(&v, &fb(text)).unwrap()).unwrap();
        assert_eq!(
            doc.get_str("titel"),
            Some("Größe der Schrift ändern: äöüß µ Ω")
        );
        assert_eq!(
            doc.body,
            "Größe der Schrift ändern: äöüß µ Ω\n\nZweite Zeile mit \"Zitat\" und 'Apostroph'.\n"
        );

        let long = "ä".repeat(200);
        let path = speichere(&v, &fb(&long)).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        assert_eq!(doc.get_str("titel").unwrap().chars().count(), TITLE_LEN);
        assert!(path.file_name().unwrap().to_str().unwrap().len() < 120);
    }

    #[test]
    fn yaml_dangerous_input_does_not_break_the_frontmatter() {
        let (_d, v) = vault();
        let nasty = [
            "titel: falsch",
            "---",
            "- Liste: [a, b] {c}",
            "# Kommentar: & * ! | > ' \" % @ `",
            "yes",
            "123",
            "null",
            "~",
        ];
        for text in nasty {
            let mut f = fb(&format!("{text}\n---\nid: 666\n---\nRest: {text}"));
            f.kontext.ansicht = text.into();
            f.kontext.letzte_eingabe = Some(format!("{text}\n---\nzweite: Zeile"));
            let path = speichere(&v, &f).unwrap();
            let doc = frontmatter::read(&path).unwrap();
            assert_ne!(doc.get_str("id"), Some("666"));
            assert_eq!(doc.get_str("typ"), Some("feedback"));
            assert!(doc.id().is_some());
            assert_eq!(doc.get_str("ansicht"), Some(text));
            assert_eq!(
                doc.get_str("letzte_eingabe"),
                Some(format!("{text}\n---\nzweite: Zeile").as_str())
            );
            assert_eq!(doc.body, format!("{}\n", f.text.trim()));
        }
    }

    #[test]
    fn title_that_yields_no_slug_still_gets_a_valid_name() {
        let (_d, v) = vault();
        let path = speichere(&v, &fb("∑∫∂ ???")).unwrap();
        assert!(path.to_str().unwrap().ends_with("-ohne-titel.md"));
    }

    /// A minimal valid PNG header of the given width (the rest is not checked).
    fn png(breite: u32) -> Vec<u8> {
        let mut v = PNG_SIGNATURE.to_vec();
        v.extend_from_slice(&13u32.to_be_bytes());
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&breite.to_be_bytes());
        v.extend_from_slice(&600u32.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        v
    }

    fn markierung(text: &str) -> Markierung {
        Markierung {
            nr: 99,
            text: text.into(),
            ziel: Some("[data-ansicht=\"lernen\"] .denkfeld > button:nth-of-type(2)".into()),
            beschriftung: Some("Senden".into()),
            zitat: None,
            rahmen: Rahmen {
                x: 10,
                y: 20,
                b: 30,
                h: -4,
            },
        }
    }

    #[test]
    fn kind_debug_fields_and_screenshot_are_written() {
        let (_d, v) = vault();
        let mut f = fb("Knopf zu hoch");
        f.art = Some(Art::Aussehen);
        f.kontext.fenster = Some("1280x800".into());
        f.kontext.darstellung = Some("dunkel graphit".into());
        f.kontext.betriebssystem = Some("windows x86_64".into());
        f.screenshot = Some(png(1280));
        f.screenshot_hinweis = Some("Applet-Flächen bleiben leer.".into());
        let path = speichere(&v, &f).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        let id = doc.id().unwrap();
        assert_eq!(doc.get_str("art"), Some("aussehen"));
        assert_eq!(doc.get_str("fenster"), Some("1280x800"));
        assert_eq!(doc.get_str("darstellung"), Some("dunkel graphit"));
        assert_eq!(doc.get_str("betriebssystem"), Some("windows x86_64"));
        let name = format!("{id}.png");
        let verweis = format!("bilder/{name}");
        assert_eq!(doc.get_str("screenshot"), Some(verweis.as_str()));
        assert_eq!(
            doc.get_str("screenshot_hinweis"),
            Some("Applet-Flächen bleiben leer.")
        );
        assert!(!doc.meta.contains_key("screenshot_roh"));
        let bild = path.parent().unwrap().join(&verweis);
        assert_eq!(std::fs::read(bild).unwrap(), png(1280));
        assert!(
            !path.parent().unwrap().join(&name).exists(),
            "not next to the .md"
        );
    }

    #[test]
    fn old_style_feedback_has_none_of_the_new_keys() {
        let (_d, v) = vault();
        let doc = frontmatter::read(&speichere(&v, &fb("Alt")).unwrap()).unwrap();
        for key in [
            "art",
            "screenshot",
            "screenshot_roh",
            "screenshot_hinweis",
            "markierungen",
            "fenster",
            "darstellung",
            "betriebssystem",
            "anhaenge",
            "anhaenge_hinweis",
        ] {
            assert!(!doc.meta.contains_key(key), "{key} should be absent");
        }
    }

    #[test]
    fn bad_screenshot_is_dropped_with_a_hint_and_the_text_is_kept() {
        let (_d, v) = vault();
        for (bytes, grund) in [
            (b"GIF89a....................".to_vec(), "kein PNG"),
            (png(1281), "1281 px breit"),
            (vec![0u8; SCREENSHOT_MAX_BYTES + 1], "zu groß"),
        ] {
            let mut f = fb("Mit kaputtem Bild");
            f.screenshot = Some(bytes);
            f.screenshot_roh = Some(png(800));
            let path = speichere(&v, &f).unwrap();
            let doc = frontmatter::read(&path).unwrap();
            assert!(!doc.meta.contains_key("screenshot"));
            assert!(!doc.meta.contains_key("screenshot_roh"));
            let hinweis = doc.get_str("screenshot_hinweis").unwrap();
            assert!(hinweis.contains(grund), "{hinweis}");
            assert_eq!(doc.body, "Mit kaputtem Bild\n");
        }
        assert_eq!(pngs(&v), 0);
    }

    #[test]
    fn raw_screenshot_goes_next_to_the_marked_one() {
        let (_d, v) = vault();
        let mut f = fb("Hier");
        f.screenshot = Some(png(1200));
        f.screenshot_roh = Some(png(1200));
        f.markierungen = vec![markierung("zu groß")];
        let path = speichere(&v, &f).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        let id = doc.id().unwrap();
        let roh = format!("bilder/{id}-roh.png");
        assert_eq!(doc.get_str("screenshot_roh"), Some(roh.as_str()));
        assert!(path.parent().unwrap().join(roh).exists());
    }

    #[test]
    fn marks_are_numbered_cleaned_and_kept_in_order() {
        let (_d, v) = vault();
        let mut f = fb("Zwei Stellen");
        let mut zweite = markierung("Zitat\r\nstimmt nicht\0");
        zweite.ziel = None;
        zweite.beschriftung = Some("   ".into());
        zweite.zitat = Some("E = mc²".into());
        f.markierungen = vec![markierung("Knopf zu hoch"), zweite];
        let path = speichere(&v, &f).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        let liste = doc.meta.get("markierungen").unwrap().as_sequence().unwrap();
        assert_eq!(liste.len(), 2);
        let erste = &liste[0];
        assert_eq!(erste["nr"].as_u64(), Some(1));
        assert_eq!(erste["text"].as_str(), Some("Knopf zu hoch"));
        assert_eq!(erste["beschriftung"].as_str(), Some("Senden"));
        assert!(erste["ziel"].as_str().unwrap().contains("denkfeld"));
        assert_eq!(erste["rahmen"]["x"].as_i64(), Some(10));
        assert_eq!(
            erste["rahmen"]["h"].as_i64(),
            Some(0),
            "negative size clamps"
        );
        let zweite = &liste[1];
        assert_eq!(zweite["nr"].as_u64(), Some(2));
        assert_eq!(zweite["text"].as_str(), Some("Zitat\nstimmt nicht"));
        assert_eq!(zweite["zitat"].as_str(), Some("E = mc²"));
        assert!(zweite.get("ziel").is_none());
        assert!(zweite.get("beschriftung").is_none());
        // Stable key order inside a mark.
        let nr = raw.find("nr: 1").unwrap();
        let text = raw[nr..].find("text:").unwrap();
        let rahmen = raw[nr..].find("rahmen:").unwrap();
        assert!(text < rahmen);
    }

    #[test]
    fn marks_alone_make_a_feedback() {
        let (_d, v) = vault();
        let mut f = fb("  ");
        f.markierungen = vec![markierung(""), markierung("Abstand zu klein")];
        let doc = frontmatter::read(&speichere(&v, &f).unwrap()).unwrap();
        assert_eq!(doc.get_str("titel"), Some("2. Abstand zu klein"));
        assert_eq!(doc.body, "2. Abstand zu klein\n");

        let mut leer = fb("");
        leer.markierungen = vec![markierung("  ")];
        assert!(matches!(speichere(&v, &leer), Err(Error::EmptyFeedback)));
    }

    #[test]
    fn too_many_marks_are_cut_and_long_comments_shortened() {
        let (_d, v) = vault();
        let mut f = fb("Viele");
        f.markierungen = (0..40).map(|_| markierung(&"x".repeat(2000))).collect();
        let doc = frontmatter::read(&speichere(&v, &f).unwrap()).unwrap();
        let liste = doc.meta.get("markierungen").unwrap().as_sequence().unwrap();
        assert_eq!(liste.len(), MARKIERUNGEN_MAX);
        let text = liste[0]["text"].as_str().unwrap();
        assert_eq!(text.chars().count(), KOMMENTAR_MAX + 1);
        assert!(text.ends_with('…'));
    }

    #[test]
    fn kind_and_marks_come_from_the_app_as_json() {
        let art: Art = serde_json::from_str("\"inhalt\"").unwrap();
        assert_eq!(art, Art::Inhalt);
        assert!(serde_json::from_str::<Art>("\"sonstiges\"").is_err());
        let m: Markierung =
            serde_json::from_str(r#"{"nr":1,"text":"a","rahmen":{"x":1,"y":2,"b":3,"h":4}}"#)
                .unwrap();
        assert_eq!(m.ziel, None);
        assert_eq!(m.rahmen.h, 4);
    }

    /// All PNG files anywhere below `eingang/feedback/`.
    fn pngs(v: &Vault) -> usize {
        fn zaehle(dir: &Path) -> usize {
            let Ok(eintraege) = std::fs::read_dir(dir) else {
                return 0;
            };
            eintraege
                .map(|e| e.unwrap().path())
                .map(|p| {
                    if p.is_dir() {
                        zaehle(&p)
                    } else {
                        usize::from(p.extension().is_some_and(|x| x == "png"))
                    }
                })
                .sum()
        }
        zaehle(&v.path(FOLDER))
    }

    fn gitignore(v: &Vault) -> String {
        std::fs::read_to_string(v.root().join(".gitignore")).unwrap()
    }

    #[test]
    fn screenshots_are_kept_out_of_git_once_and_other_lines_stay() {
        let (_d, v) = vault();
        let vorher = gitignore(&v);
        // Without a screenshot the .gitignore is not touched.
        speichere(&v, &fb("ohne Bild")).unwrap();
        assert_eq!(gitignore(&v), vorher);
        for _ in 0..3 {
            let mut f = fb("mit Bild");
            f.screenshot = Some(png(800));
            speichere(&v, &f).unwrap();
        }
        let nachher = gitignore(&v);
        assert!(nachher.starts_with(&vorher), "existing lines unchanged");
        assert_eq!(nachher.matches(BILDER_IGNORE).count(), 1, "{nachher}");
        assert!(nachher.ends_with(&format!("{BILDER_IGNORE}\n")));
    }

    #[test]
    fn ignore_line_is_added_to_a_file_without_final_newline_or_created() {
        let (d, v) = vault();
        let pfad = d.path().join(".gitignore");
        std::fs::write(&pfad, "eigenes/\n*.tmp").unwrap();
        sichere_ignore(&v).unwrap();
        assert_eq!(
            std::fs::read_to_string(&pfad).unwrap(),
            format!("eigenes/\n*.tmp\n{BILDER_IGNORE}\n")
        );
        // A hand-written variant with leading slash counts as present.
        std::fs::write(&pfad, "/eingang/feedback/bilder\n").unwrap();
        sichere_ignore(&v).unwrap();
        assert_eq!(
            std::fs::read_to_string(&pfad).unwrap(),
            "/eingang/feedback/bilder\n"
        );
        std::fs::remove_file(&pfad).unwrap();
        sichere_ignore(&v).unwrap();
        assert_eq!(
            std::fs::read_to_string(&pfad).unwrap(),
            format!("{BILDER_IGNORE}\n")
        );
    }

    fn schreibe_md(v: &Vault, name: &str, text: &str) {
        let ordner = v.path(FOLDER);
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(ordner.join(name), text).unwrap();
    }

    #[test]
    fn list_of_a_vault_without_feedback_is_empty() {
        let (_d, v) = vault();
        assert!(feedback_liste(&v).unwrap().is_empty());
    }

    #[test]
    fn a_comment_on_a_feature_keeps_its_reference_and_whole_text() {
        let (_d, v) = vault();
        let mut f = fb("Das soll noch besser werden,\nvor allem das Tempo.");
        f.kontext.feature = Some("brett".into());
        f.kontext.unterpunkt = Some("abspielen".into());
        let path = speichere(&v, &f).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        assert_eq!(doc.get_str("feature"), Some("brett"));
        speichere(&v, &fb("Ohne Bezug\nzweite Zeile")).unwrap();
        let liste = feedback_liste(&v).unwrap();
        let k = liste.iter().find(|e| e.feature.is_some()).unwrap();
        assert_eq!(k.unterpunkt.as_deref(), Some("abspielen"));
        assert_eq!(
            k.text.as_deref(),
            Some("Das soll noch besser werden,\nvor allem das Tempo.")
        );
        let ohne = liste.iter().find(|e| e.feature.is_none()).unwrap();
        assert_eq!(ohne.unterpunkt, None);
        assert_eq!(ohne.text.as_deref(), Some("Ohne Bezug\nzweite Zeile"));
    }

    #[test]
    fn regular_feedback_keeps_full_body_text_when_title_is_truncated() {
        let (_d, v) = vault();
        let langer_text = format!(
            "{} und noch viel mehr Details dahinter.\nZweite Zeile.",
            "x".repeat(TITLE_LEN + 20)
        );
        speichere(&v, &fb(&langer_text)).unwrap();
        schreibe_md(
            &v,
            "01JD0000000000000000000009-leer.md",
            "---\nid: 01JD0000000000000000000009\ntyp: feedback\nschema: 1\ntitel: Nur Titel\nerstellt: 2026-10-20T10:00:00+01:00\n---\n   \n",
        );
        let liste = feedback_liste(&v).unwrap();
        let lang = liste.iter().find(|e| e.text.is_some()).unwrap();
        assert_eq!(lang.feature, None);
        assert!(lang.titel.chars().count() <= TITLE_LEN);
        assert_eq!(lang.text.as_deref(), Some(langer_text.as_str()));
        let leer = liste
            .iter()
            .find(|e| e.id == "01JD0000000000000000000009")
            .unwrap();
        assert_eq!(leer.text, None);
    }

    #[test]
    fn feedback_on_a_novelty_keeps_its_reference() {
        let (_d, v) = vault();
        let mut f = fb("Probiert, klappt.");
        f.kontext.neuerung = Some("bau-bereich".into());
        let path = speichere(&v, &f).unwrap();
        assert_eq!(
            frontmatter::read(&path).unwrap().get_str("neuerung"),
            Some("bau-bereich")
        );
        speichere(&v, &fb("Ohne Bezug")).unwrap();
        let liste = feedback_liste(&v).unwrap();
        let mit: Vec<_> = liste.iter().filter_map(|e| e.neuerung.as_deref()).collect();
        assert_eq!(mit, ["bau-bereich"]);
    }

    #[test]
    fn list_reads_written_feedback_as_new() {
        let (_d, v) = vault();
        let mut f = fb("Knopf zu klein\nmehr Text");
        f.art = Some(Art::Aussehen);
        let path = speichere(&v, &f).unwrap();
        let id = frontmatter::read(&path).unwrap().id().unwrap().to_string();
        let liste = feedback_liste(&v).unwrap();
        assert_eq!(liste.len(), 1);
        let e = &liste[0];
        assert_eq!(e.id, id);
        assert_eq!(e.titel, "Knopf zu klein");
        assert_eq!(e.art, Some(Art::Aussehen));
        assert_eq!(e.ansicht.as_deref(), Some("lernen"));
        assert!(e.erstellt.is_some());
        assert_eq!(e.status, FeedbackStatus::Neu);
        assert_eq!(e.antwort, None);
        assert_eq!(e.antwort_am, None);
    }

    #[test]
    fn list_reads_status_and_answer_of_the_lead() {
        let (_d, v) = vault();
        schreibe_md(
            &v,
            "01JD0000000000000000000001-a.md",
            "---\nid: 01JD0000000000000000000001\ntyp: feedback\nschema: 1\ntitel: Alt\nerstellt: 2026-10-28T10:00:00+01:00\nart: fehler\nstatus: erledigt\nantwort: |\n  Behoben in 0.4.\n  Danke.\nantwort_am: 2026-10-30\n---\nAlt\n",
        );
        schreibe_md(
            &v,
            "01JD0000000000000000000002-b.md",
            "---\nid: 01JD0000000000000000000002\ntyp: feedback\nschema: 1\ntitel: Neu\nerstellt: 2026-10-29T10:00:00+01:00\nstatus: in-arbeit\n---\nNeu\n",
        );
        let liste = feedback_liste(&v).unwrap();
        assert_eq!(liste.len(), 2);
        assert_eq!(liste[0].titel, "Neu", "newest first");
        assert_eq!(liste[0].status, FeedbackStatus::InArbeit);
        assert_eq!(liste[0].art, None);
        let alt = &liste[1];
        assert_eq!(alt.status, FeedbackStatus::Erledigt);
        assert!(alt.status.abgeschlossen());
        assert_eq!(alt.art, Some(Art::Fehler));
        assert_eq!(alt.antwort.as_deref(), Some("Behoben in 0.4.\nDanke."));
        assert_eq!(alt.antwort_am.as_deref(), Some("2026-10-30"));
    }

    #[test]
    fn list_is_lenient_with_unknown_values_and_broken_files() {
        let (_d, v) = vault();
        schreibe_md(
            &v,
            "01JD0000000000000000000003-x.md",
            "---\nid: 01JD0000000000000000000003\ntyp: feedback\nschema: 1\ntitel: Seltsam\nstatus: vielleicht\nart: sonstiges\nantwort: '   '\n---\nText\n",
        );
        // Not closed, another type, not Markdown, a subfolder: all skipped without error.
        schreibe_md(&v, "kaputt.md", "---\ntitel: offen\n");
        schreibe_md(
            &v,
            "01JD0000000000000000000004-y.md",
            "---\nid: 01JD0000000000000000000004\ntyp: notiz\nschema: 1\ntitel: Notiz\n---\n",
        );
        schreibe_md(&v, "liesmich.txt", "nichts");
        std::fs::create_dir_all(v.path(FOLDER).join(BILDER)).unwrap();
        let liste = feedback_liste(&v).unwrap();
        assert_eq!(liste.len(), 1);
        let e = &liste[0];
        assert_eq!(e.titel, "Seltsam");
        assert_eq!(
            e.status,
            FeedbackStatus::Neu,
            "unknown status counts as neu"
        );
        assert_eq!(e.art, None);
        assert_eq!(e.antwort, None, "blank answer is no answer");
        assert_eq!(e.erstellt, None);
    }

    #[test]
    fn status_words_and_json_form() {
        for (wort, status) in [
            ("neu", FeedbackStatus::Neu),
            ("geplant", FeedbackStatus::Geplant),
            ("in-arbeit", FeedbackStatus::InArbeit),
            ("erledigt", FeedbackStatus::Erledigt),
            ("verworfen", FeedbackStatus::Verworfen),
        ] {
            assert_eq!(FeedbackStatus::aus_text(wort), Some(status));
            assert_eq!(
                serde_json::to_string(&status).unwrap(),
                format!("\"{wort}\"")
            );
        }
        assert_eq!(FeedbackStatus::aus_text("fertig"), None);
        assert!(FeedbackStatus::Verworfen.abgeschlossen());
        assert!(!FeedbackStatus::Geplant.abgeschlossen());
    }

    #[test]
    fn a_failed_markdown_write_removes_its_images() {
        let (_d, v) = vault();
        let id = Id::new();
        let mut f = fb("Aufräumen");
        f.screenshot = Some(png(800));
        f.screenshot_roh = Some(png(800));
        // A directory where the Markdown file should go makes the atomic rename fail.
        let ziel = v.path(FOLDER).join(file_name(&id, "Aufräumen"));
        std::fs::create_dir_all(ziel.join("blockiert")).unwrap();
        assert!(speichere_als(&v, &f, id).is_err());
        assert_eq!(pngs(&v), 0);
    }

    fn anhaenge(doc: &Document) -> Vec<String> {
        doc.meta
            .get("anhaenge")
            .and_then(Value::as_sequence)
            .map(|l| l.iter().map(|v| v.as_str().unwrap().to_string()).collect())
            .unwrap_or_default()
    }

    #[test]
    fn own_pictures_land_beside_the_screenshot_with_the_extension_of_their_bytes() {
        let (_d, v) = vault();
        let mut f = fb("Vorbild aus Obsidian");
        f.screenshot = Some(png(800));
        f.anhaenge = vec![
            bild::tests::png(1920),
            bild::tests::jpg(1920),
            bild::tests::webp(1920),
        ];
        let path = speichere(&v, &f).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        let id = doc.id().unwrap();
        assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
        assert_eq!(
            doc.get_str("screenshot"),
            Some(format!("bilder/{id}.png").as_str())
        );
        let erwartet = ["1.png", "2.jpg", "3.webp"].map(|e| format!("bilder/{id}-anhang-{e}"));
        assert_eq!(anhaenge(&doc), erwartet);
        assert!(!doc.meta.contains_key("anhaenge_hinweis"));
        let ordner = path.parent().unwrap();
        for (rel, bytes) in erwartet.iter().zip(&f.anhaenge) {
            assert_eq!(&std::fs::read(ordner.join(rel)).unwrap(), bytes);
        }
    }

    #[test]
    fn own_pictures_alone_keep_the_folder_out_of_git() {
        let (_d, v) = vault();
        std::fs::remove_file(v.root().join(".gitignore")).unwrap();
        let mut f = fb("Ohne Screenshot");
        f.anhaenge = vec![bild::tests::png(800)];
        speichere(&v, &f).unwrap();
        assert_eq!(gitignore(&v), format!("{BILDER_IGNORE}\n"));
    }

    #[test]
    fn a_bad_picture_only_costs_itself_and_keeps_its_position() {
        let (_d, v) = vault();
        let mut f = fb("Der Text bleibt");
        f.anhaenge = vec![
            bild::tests::png(800),
            b"GIF89a................".to_vec(),
            Vec::new(),
            bild::tests::jpg(2000),
        ];
        let path = speichere(&v, &f).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        let id = doc.id().unwrap();
        assert_eq!(anhaenge(&doc), [format!("bilder/{id}-anhang-1.png")]);
        assert_eq!(
            doc.get_str("anhaenge_hinweis"),
            Some(
                "Bild 2 nicht gespeichert: nur PNG, JPG oder WebP. \
                 Bild 3 nicht gespeichert: nur PNG, JPG oder WebP. \
                 Bild 4 nicht gespeichert: 2000 px breit, höchstens 1920 px."
            )
        );
        assert_eq!(doc.body, "Der Text bleibt\n");
        assert_eq!(pngs(&v), 1);
    }

    #[test]
    fn a_fifth_picture_is_dropped_with_a_hint() {
        let (_d, v) = vault();
        let mut f = fb("Viele");
        f.anhaenge = vec![png(800); ANHAENGE_MAX + 2];
        let doc = frontmatter::read(&speichere(&v, &f).unwrap()).unwrap();
        assert_eq!(anhaenge(&doc).len(), ANHAENGE_MAX);
        assert_eq!(
            doc.get_str("anhaenge_hinweis"),
            Some("2 Bilder weggelassen, höchstens 4.")
        );
    }

    #[test]
    fn a_failed_markdown_write_removes_the_own_pictures_too() {
        let (_d, v) = vault();
        let id = Id::new();
        let mut f = fb("Aufräumen");
        f.anhaenge = vec![png(800), png(800)];
        let ziel = v.path(FOLDER).join(file_name(&id, "Aufräumen"));
        std::fs::create_dir_all(ziel.join("blockiert")).unwrap();
        assert!(speichere_als(&v, &f, id).is_err());
        assert_eq!(pngs(&v), 0);
    }

    #[test]
    fn answering_leaves_the_list_of_pictures_alone() {
        let (_d, v) = vault();
        let mut f = fb("Mit Bild");
        f.anhaenge = vec![png(800)];
        let path = speichere(&v, &f).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        let id = doc.id().unwrap().to_string();
        let vorher = anhaenge(&doc);
        feedback_beantworten(&v, &id, FeedbackStatus::Geplant, Some("Kommt")).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        assert_eq!(anhaenge(&doc), vorher);
        assert_eq!(doc.get_str("status"), Some("geplant"));
    }

    const FB_ID: &str = "01JD0000000000000000000001";

    fn feedback_datei_schreiben(v: &Vault, name: &str, text: &str) -> PathBuf {
        let p = v.path(FOLDER).join(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, text).unwrap();
        p
    }

    /// A feedback as the app writes it, with a list and keys after where the new lines go.
    const ROH: &str = "---\nid: 01JD0000000000000000000001\ntyp: feedback\nschema: 1\ntitel: Knopf zu hoch\nerstellt: 2026-10-30T09:00:00+01:00\nart: aussehen\nmarkierungen:\n- nr: 1\n  text: hier\n  rahmen: {x: 1, y: 2, b: 3, h: 4}\nfenster: 1280x800\n---\nKnopf zu hoch\n\n## Debug\n- theme: dunkel\n";

    fn lies_text(p: &Path) -> String {
        std::fs::read_to_string(p).unwrap()
    }

    #[test]
    fn answering_changes_only_the_three_lines() {
        let (_d, v) = vault();
        let p = feedback_datei_schreiben(&v, &format!("{FB_ID}-knopf.md"), ROH);
        let (pfad, e) = feedback_beantworten(
            &v,
            &FB_ID.to_lowercase(),
            FeedbackStatus::Geplant,
            Some("Kommt in 0.4.2"),
        )
        .unwrap();
        assert_eq!(pfad, p);
        assert_eq!(e.status, FeedbackStatus::Geplant);
        assert_eq!(e.antwort.as_deref(), Some("Kommt in 0.4.2"));
        let am = e.antwort_am.clone().unwrap();
        assert!(chrono::DateTime::parse_from_rfc3339(&am).is_ok(), "{am}");
        // Everything else byte for byte: the old text plus three lines before the closing `---`.
        let erwartet = ROH.replacen(
            "fenster: 1280x800\n---\n",
            &format!(
                "fenster: 1280x800\nstatus: geplant\nantwort: Kommt in 0.4.2\nantwort_am: {am}\n---\n"
            ),
            1,
        );
        assert_eq!(lies_text(&p), erwartet);

        // Several lines: a literal block that replaces the old answer in place.
        let (_, e) = feedback_beantworten(
            &v,
            FB_ID,
            FeedbackStatus::Erledigt,
            Some("Erledigt.\r\n\r\n- Knopf: 34 px\n---"),
        )
        .unwrap();
        assert_eq!(e.status, FeedbackStatus::Erledigt);
        assert_eq!(
            e.antwort.as_deref(),
            Some("Erledigt.\n\n- Knopf: 34 px\n---")
        );
        let neu = lies_text(&p);
        assert!(
            neu.contains(
                "fenster: 1280x800\nstatus: erledigt\nantwort: |\n  Erledigt.\n\n  - Knopf: 34 px\n  ---\nantwort_am: "
            ),
            "{neu}"
        );
        assert!(
            neu.starts_with(&ROH[..ROH.find("fenster").unwrap()]),
            "{neu}"
        );
        assert!(neu.ends_with("---\nKnopf zu hoch\n\n## Debug\n- theme: dunkel\n"));
        let doc = frontmatter::read(&p).unwrap();
        assert_eq!(
            doc.meta
                .get("markierungen")
                .unwrap()
                .as_sequence()
                .unwrap()
                .len(),
            1
        );

        // A one-line answer again: the block goes as a whole, no line is left behind.
        feedback_beantworten(&v, FB_ID, FeedbackStatus::Verworfen, Some("Doch nicht.")).unwrap();
        let neu = lies_text(&p);
        assert!(
            neu.contains("status: verworfen\nantwort: Doch nicht.\nantwort_am: "),
            "{neu}"
        );
        assert!(!neu.contains("Knopf: 34"), "{neu}");

        // Status only: the answer and its date stay.
        let (_, e) = feedback_beantworten(&v, FB_ID, FeedbackStatus::InArbeit, None).unwrap();
        assert_eq!(e.status, FeedbackStatus::InArbeit);
        assert_eq!(e.antwort.as_deref(), Some("Doch nicht."));
        assert_eq!(
            feedback_liste(&v).unwrap()[0].status,
            FeedbackStatus::InArbeit
        );
    }

    #[test]
    fn answering_keeps_crlf_and_replaces_lines_in_place() {
        let (_d, v) = vault();
        let roh = "---\r\nid: 01JD0000000000000000000001\r\ntyp: feedback\r\nschema: 1\r\nstatus: neu # von Hand\r\ntitel: X\r\n---\r\nText\r\n";
        let p = feedback_datei_schreiben(&v, "01JD0000000000000000000001-x.md", roh);
        feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, None).unwrap();
        assert_eq!(
            lies_text(&p),
            roh.replace("status: neu # von Hand", "status: geplant")
        );
    }

    #[test]
    fn answering_refuses_bad_input_and_leaves_files_alone() {
        let (_d, v) = vault();
        // No folder yet.
        assert!(feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, None).is_err());
        let p = feedback_datei_schreiben(&v, &format!("{FB_ID}-knopf.md"), ROH);
        let andere = "01JD0000000000000000000009";
        assert!(feedback_beantworten(&v, andere, FeedbackStatus::Geplant, None).is_err());
        assert!(feedback_beantworten(&v, " ", FeedbackStatus::Geplant, None).is_err());
        let lang = "x".repeat(ANTWORT_MAX + 1);
        assert!(feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, Some(&lang)).is_err());
        assert_eq!(lies_text(&p), ROH);

        // Another type in the folder is not a feedback.
        let fremd = "---\nid: 01JD0000000000000000000002\ntyp: notiz\nschema: 1\ntitel: N\n---\n";
        let q = feedback_datei_schreiben(&v, "01JD0000000000000000000002-n.md", fremd);
        let id2 = "01JD0000000000000000000002";
        assert!(feedback_beantworten(&v, id2, FeedbackStatus::Geplant, None).is_err());
        assert_eq!(lies_text(&q), fremd);

        // A file in a subfolder is not found; two files with the same id are refused.
        let id3 = "01JD0000000000000000000003";
        feedback_datei_schreiben(&v, &format!("unter/{id3}-u.md"), &ROH.replace(FB_ID, id3));
        assert!(feedback_beantworten(&v, id3, FeedbackStatus::Geplant, None).is_err());
        feedback_datei_schreiben(&v, &format!("{FB_ID}-zwilling.md"), ROH);
        let err = feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, None).unwrap_err();
        assert!(err.to_string().contains("2 feedback files"), "{err}");
        assert_eq!(lies_text(&p), ROH);
    }

    #[test]
    fn answering_refuses_a_form_it_cannot_edit() {
        let (_d, v) = vault();
        // `status :` with a space is not found; the added line would make the key appear
        // twice, so the read-back check refuses and nothing is written.
        let roh = ROH.replace("fenster: 1280x800\n", "fenster: 1280x800\nstatus : neu\n");
        let p = feedback_datei_schreiben(&v, &format!("{FB_ID}-knopf.md"), &roh);
        assert!(feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, Some("a")).is_err());
        assert_eq!(lies_text(&p), roh);
    }

    #[test]
    fn line_separators_in_an_answer_become_line_breaks() {
        let (_d, v) = vault();
        feedback_datei_schreiben(&v, &format!("{FB_ID}-knopf.md"), ROH);
        let (_, e) = feedback_beantworten(
            &v,
            FB_ID,
            FeedbackStatus::Geplant,
            Some("a\u{2028}b\u{2029}c"),
        )
        .unwrap();
        assert_eq!(e.antwort.as_deref(), Some("a\nb\nc"));
    }

    #[test]
    fn answering_is_atomic_and_leaves_no_temp_file() {
        let (_d, v) = vault();
        feedback_datei_schreiben(&v, &format!("{FB_ID}-knopf.md"), ROH);
        feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, Some("a\nb")).unwrap();
        let namen: Vec<_> = std::fs::read_dir(v.path(FOLDER))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(namen.len(), 1, "{namen:?}");
    }

    /// Creates a file symlink; false where the OS does not allow it (Windows without
    /// developer mode), then the test has nothing to check.
    fn datei_link(ziel: &Path, link: &Path) -> bool {
        #[cfg(unix)]
        return std::os::unix::fs::symlink(ziel, link).is_ok();
        #[cfg(windows)]
        return std::os::windows::fs::symlink_file(ziel, link).is_ok();
    }

    fn ordner_link(ziel: &Path, link: &Path) -> bool {
        #[cfg(unix)]
        return std::os::unix::fs::symlink(ziel, link).is_ok();
        #[cfg(windows)]
        return std::os::windows::fs::symlink_dir(ziel, link).is_ok();
    }

    #[test]
    fn answering_refuses_symlinks() {
        let (_d, v) = vault();
        let draussen = tempfile::tempdir().unwrap();
        let ziel = draussen.path().join("fremd.md");
        std::fs::write(&ziel, ROH).unwrap();
        std::fs::create_dir_all(v.path(FOLDER)).unwrap();
        if !datei_link(&ziel, &v.path(FOLDER).join(format!("{FB_ID}-link.md"))) {
            return;
        }
        let err = feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, Some("x")).unwrap_err();
        assert!(err.to_string().contains("symbolic link"), "{err}");
        assert_eq!(lies_text(&ziel), ROH);
        // A linked file is not listed either.
        assert!(feedback_liste(&v).unwrap().is_empty());

        // The folder itself as a link.
        std::fs::remove_dir_all(v.path(FOLDER)).unwrap();
        let fremd = draussen.path().join(format!("{FB_ID}-x.md"));
        std::fs::write(&fremd, ROH).unwrap();
        if !ordner_link(draussen.path(), &v.path(FOLDER)) {
            return;
        }
        let err = feedback_beantworten(&v, FB_ID, FeedbackStatus::Geplant, Some("x")).unwrap_err();
        assert!(err.to_string().contains("symbolic link"), "{err}");
        assert_eq!(lies_text(&fremd), ROH);
    }

    fn sprach_fb() -> Feedback {
        let mut f = fb("Sprach-Feedback, 01:30 min.");
        f.sprache = Some(Sprachaufnahme {
            dauer_sek: 90,
            transkript: vec![
                Zeitstueck {
                    sek: 0,
                    text: "Das gefällt mir nicht,\nder Knopf ist zu klein.".into(),
                },
                Zeitstueck {
                    sek: 60,
                    text: "  ".into(),
                },
                Zeitstueck {
                    sek: 75,
                    text: "Und hier passiert nichts.".into(),
                },
            ],
            spur: vec![
                Zeitstueck {
                    sek: 0,
                    text: "Start, Ansicht: heute".into(),
                },
                Zeitstueck {
                    sek: 12,
                    text: "Klick: button.primaer „Weiter“".into(),
                },
            ],
        });
        f
    }

    #[test]
    fn voice_feedback_gets_its_source_and_both_sections() {
        let (_d, v) = vault();
        let path = speichere(&v, &sprach_fb()).unwrap();
        let doc = frontmatter::read(&path).unwrap();
        assert_eq!(doc.get_str("quelle"), Some("sprache"));
        assert_eq!(doc.get_str("titel"), Some("Sprach-Feedback, 01:30 min."));
        assert_eq!(
            doc.body,
            "Sprach-Feedback, 01:30 min.\n\n## Transkript\n\n\
             [00:00] Das gefällt mir nicht, der Knopf ist zu klein.\n\n\
             [01:15] Und hier passiert nichts.\n\n## Spur\n\n\
             - [00:00] Start, Ansicht: heute\n\
             - [00:12] Klick: button.primaer „Weiter“\n"
        );
    }

    #[test]
    fn written_feedback_has_no_source() {
        let (_d, v) = vault();
        let path = speichere(&v, &fb("Schrift zu klein")).unwrap();
        assert_eq!(frontmatter::read(&path).unwrap().get_str("quelle"), None);
    }

    #[test]
    fn voice_feedback_without_a_word_is_refused_and_writes_nothing() {
        let (_d, v) = vault();
        let mut f = sprach_fb();
        f.sprache.as_mut().unwrap().transkript = vec![Zeitstueck {
            sek: 0,
            text: " \n ".into(),
        }];
        assert!(matches!(speichere(&v, &f), Err(Error::EmptyFeedback)));
        assert!(feedback_liste(&v).unwrap().is_empty());
    }

    #[test]
    fn voice_feedback_is_cut_to_its_limits() {
        let (_d, v) = vault();
        let mut f = sprach_fb();
        let s = f.sprache.as_mut().unwrap();
        s.transkript = (0..3)
            .map(|i| Zeitstueck {
                sek: i * 60,
                text: "a".repeat(TRANSKRIPT_MAX / 2 + 10),
            })
            .collect();
        s.spur = (0..SPUR_MAX as u32 + 5)
            .map(|i| Zeitstueck {
                sek: i,
                text: "b".repeat(SPUR_ZEILE_MAX + 50),
            })
            .collect();
        let path = speichere(&v, &f).unwrap();
        let body = frontmatter::read(&path).unwrap().body;
        let a: usize = body
            .lines()
            .filter(|l| l.starts_with("[0"))
            .map(|l| l.chars().filter(|&c| c == 'a').count())
            .sum();
        assert_eq!(a, TRANSKRIPT_MAX);
        assert!(body.contains("Rest weggelassen"));
        assert_eq!(
            body.lines().filter(|l| l.starts_with("- [")).count(),
            SPUR_MAX
        );
        assert!(body.contains("- 5 weitere Einträge weggelassen."));
        let laengste = body
            .lines()
            .filter(|l| l.starts_with("- ["))
            .map(|l| l.chars().count())
            .max()
            .unwrap();
        assert_eq!(laengste, "- [00:00] ".len() + SPUR_ZEILE_MAX + 1);
    }

    #[test]
    fn image_only_feedback_saves_without_text_and_keeps_clean_title() {
        let (_d, v) = vault();
        let mut png = PNG_SIGNATURE.to_vec();
        png.extend_from_slice(&[0, 0, 0, 13, b'I', b'H', b'D', b'R']);
        png.extend_from_slice(&100u32.to_be_bytes());
        png.extend_from_slice(&50u32.to_be_bytes());
        png.extend_from_slice(&[8, 2, 0, 0, 0]);

        // Empty text without any image is still rejected.
        assert!(matches!(
            speichere(&v, &fb("   ")),
            Err(Error::EmptyFeedback)
        ));

        // Attachment without text saves with a clean title.
        let mut mit_anhang = fb("");
        mit_anhang.anhaenge = vec![png.clone()];
        let pfad = speichere(&v, &mit_anhang).unwrap();
        let doc = frontmatter::read(&pfad).unwrap();
        assert_eq!(doc.get_str("titel"), Some("Bild-Feedback"));
        assert!(doc.meta.get("anhaenge").is_some());

        // Screenshot with only an auto-attached Debug section gets a clean title instead of "## Debug".
        let mut mit_shot = fb("## Debug\n\n- Fenster: 1280x800\n");
        mit_shot.screenshot = Some(png);
        let pfad_shot = speichere(&v, &mit_shot).unwrap();
        let doc_shot = frontmatter::read(&pfad_shot).unwrap();
        assert_eq!(doc_shot.get_str("titel"), Some("Screenshot-Feedback"));
        assert!(doc_shot.get_str("screenshot").is_some());

        // A user's own heading stays the title even with a screenshot.
        let mut eigene = fb("## Formel fehlt\n\nIn Aufgabe 2.");
        eigene.screenshot = mit_shot.screenshot.clone();
        let doc_eigen = frontmatter::read(&speichere(&v, &eigene).unwrap()).unwrap();
        assert_eq!(doc_eigen.get_str("titel"), Some("## Formel fehlt"));
    }

    #[test]
    fn bilder_sync_is_off_by_default_and_toggling_updates_gitignore() {
        let (_d, v) = vault();
        let basis = gitignore(&v);
        assert!(!bilder_sync_an(&v));

        // Default (OFF): whole folder is ignored, unchanged behavior.
        sichere_ignore(&v).unwrap();
        assert!(gitignore(&v).lines().any(|l| l.trim() == BILDER_IGNORE));

        // Switch ON: folder ignore is removed, *-roh.png is always ignored, existing lines stay.
        bilder_sync_setzen(&v, true).unwrap();
        assert!(bilder_sync_an(&v));
        let an_text = gitignore(&v);
        assert!(an_text.starts_with(&basis), "existing lines unchanged");
        assert!(
            !an_text.lines().any(|l| l.trim() == BILDER_IGNORE),
            "folder ignore must be removed when sync is ON: {an_text}"
        );
        assert!(
            an_text.lines().any(|l| l.trim() == BILDER_ROH_IGNORE),
            "*-roh.png must always be ignored: {an_text}"
        );

        // Idempotent when called again.
        sichere_ignore(&v).unwrap();
        assert_eq!(gitignore(&v), an_text);

        // Switch OFF again: restores folder ignore and removes managed sync block.
        bilder_sync_setzen(&v, false).unwrap();
        assert!(!bilder_sync_an(&v));
        let aus_text = gitignore(&v);
        assert!(aus_text.starts_with(&basis));
        assert!(aus_text.lines().any(|l| l.trim() == BILDER_IGNORE));
        assert!(!aus_text.lines().any(|l| l.trim() == BILDER_ROH_IGNORE));
    }

    #[test]
    fn bilder_sync_always_ignores_raw_and_oversized_files() {
        let (_d, v) = vault();
        bilder_sync_setzen(&v, true).unwrap();

        let ordner = v.path(FOLDER).join(BILDER);
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(ordner.join("01a.png"), vec![0u8; 100 * 1024]).unwrap();
        std::fs::write(ordner.join("01a-roh.png"), vec![0u8; 100 * 1024]).unwrap();
        std::fs::write(ordner.join("01b.png"), vec![0u8; SCREENSHOT_MAX_BYTES]).unwrap();
        std::fs::write(
            ordner.join("01c-anhang-1.png"),
            vec![0u8; SCREENSHOT_MAX_BYTES + 1],
        )
        .unwrap();

        sichere_ignore(&v).unwrap();
        let gi = gitignore(&v);
        assert!(gi.lines().any(|l| l.trim() == BILDER_ROH_IGNORE));
        assert!(!gi.contains("eingang/feedback/bilder/01a.png"));
        assert!(!gi.contains("eingang/feedback/bilder/01b.png"));
        assert!(
            gi.lines()
                .any(|l| l.trim() == "eingang/feedback/bilder/01c-anhang-1.png"),
            "file > 400 KB must be ignored: {gi}"
        );

        // Saving a feedback with screenshot, raw screenshot and an oversized (>400 KB) attachment
        // immediately keeps the oversized attachment and *-roh.png ignored while allowing the shot.
        let mut gross_anhang = png(800);
        gross_anhang.resize(SCREENSHOT_MAX_BYTES + 1024, 0);
        let mut f = fb("Mit großem Anhang");
        f.screenshot = Some(png(800));
        f.screenshot_roh = Some(png(800));
        f.anhaenge = vec![gross_anhang];
        let pfad = speichere(&v, &f).unwrap();
        let doc = frontmatter::read(&pfad).unwrap();
        let shot = doc.get_str("screenshot").unwrap();
        let anhang = doc
            .meta
            .get("anhaenge")
            .and_then(|v| v.as_sequence())
            .and_then(|s| s.first())
            .and_then(|v| v.as_str())
            .unwrap();
        let gi2 = gitignore(&v);
        assert!(gi2.lines().any(|l| l.trim() == BILDER_ROH_IGNORE));
        assert!(!gi2.contains(&format!("eingang/feedback/{shot}")));
        assert!(
            gi2.lines()
                .any(|l| l.trim() == format!("eingang/feedback/{anhang}")),
            "newly saved >400 KB attachment must be ignored: {gi2}"
        );
    }

    #[test]
    fn bilder_sync_enforces_total_folder_size_limit() {
        let (_d, v) = vault();
        bilder_sync_setzen(&v, true).unwrap();

        let ordner = v.path(FOLDER).join(BILDER);
        std::fs::create_dir_all(&ordner).unwrap();
        // 25 * 400 KB = 10_240_000 <= 10 MB; 26th pushes over BILDER_SYNC_GESAMT_MAX_BYTES.
        let erlaubt = (BILDER_SYNC_GESAMT_MAX_BYTES / SCREENSHOT_MAX_BYTES as u64) as usize;
        assert_eq!(erlaubt, 25);
        for i in 0..=erlaubt {
            let name = format!("01_{i:02}.png");
            std::fs::write(ordner.join(name), vec![0u8; SCREENSHOT_MAX_BYTES]).unwrap();
        }

        sichere_ignore(&v).unwrap();
        let gi = gitignore(&v);
        for i in 0..erlaubt {
            let eintrag = format!("eingang/feedback/bilder/01_{i:02}.png");
            assert!(
                !gi.lines().any(|l| l.trim() == eintrag),
                "within 10 MB limit should sync: {eintrag}"
            );
        }
        let ueber = format!("eingang/feedback/bilder/01_{erlaubt:02}.png");
        assert!(
            gi.lines().any(|l| l.trim() == ueber),
            "file exceeding 10 MB total limit must be ignored: {gi}"
        );
    }

    #[test]
    fn bilder_sync_escapes_glob_chars_and_git_ignores_them() {
        assert_eq!(
            escape_gitignore_name(r"a\b [1]*?#!.png  "),
            r"a\\b \[1\]\*\?\#\!.png\ \ "
        );

        let (_d, v) = vault();
        bilder_sync_setzen(&v, true).unwrap();

        let ordner = v.path(FOLDER).join(BILDER);
        std::fs::create_dir_all(&ordner).unwrap();
        let glob_name = "bild [1].png";
        std::fs::write(
            ordner.join(glob_name),
            vec![0u8; SCREENSHOT_MAX_BYTES + 1024],
        )
        .unwrap();

        sichere_ignore(&v).unwrap();
        let gi = gitignore(&v);
        assert!(
            gi.lines()
                .any(|l| l == r"eingang/feedback/bilder/bild \[1\].png"),
            "glob characters must be escaped in .gitignore: {gi}"
        );

        // Verify with real `git check-ignore` that Git actually ignores the bracketed filename.
        let init = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(v.root())
            .status()
            .unwrap();
        assert!(init.success());
        let check = std::process::Command::new("git")
            .args(["check-ignore", "-q", "eingang/feedback/bilder/bild [1].png"])
            .current_dir(v.root())
            .status()
            .unwrap();
        assert!(
            check.success(),
            "git must ignore oversized file with glob characters in name"
        );
    }

    #[cfg(unix)]
    #[test]
    fn bilder_sync_fails_closed_on_newline_or_cr_in_filename() {
        let (_d, v) = vault();
        bilder_sync_setzen(&v, true).unwrap();

        let ordner = v.path(FOLDER).join(BILDER);
        std::fs::create_dir_all(&ordner).unwrap();
        let inj = ordner.join("foo\n!*-roh.png");
        std::fs::write(&inj, vec![0u8; SCREENSHOT_MAX_BYTES + 1]).unwrap();

        sichere_ignore(&v).unwrap();
        let gi = gitignore(&v);
        assert!(
            gi.lines().any(|l| l.trim() == BILDER_IGNORE),
            "newline in filename must fail closed and ignore whole folder: {gi}"
        );
        assert!(
            !gi.lines().any(|l| l.trim() == "!*-roh.png"),
            "injected rule must never appear in .gitignore: {gi}"
        );

        std::fs::remove_file(&inj).unwrap();
        let cr = ordner.join("foo\rbar.png");
        std::fs::write(&cr, vec![0u8; 1024]).unwrap();
        sichere_ignore(&v).unwrap();
        assert!(
            gitignore(&v).lines().any(|l| l.trim() == BILDER_IGNORE),
            "CR in filename must also fail closed"
        );

        std::fs::remove_file(&cr).unwrap();
        sichere_ignore(&v).unwrap();
        assert!(
            !gitignore(&v).lines().any(|l| l.trim() == BILDER_IGNORE),
            "once offending file is gone, folder ignore is removed again"
        );
    }

    #[cfg(unix)]
    #[test]
    fn speichere_cleans_up_images_when_gitignore_refresh_fails() {
        use std::os::unix::fs::PermissionsExt;

        let (_d, v) = vault();
        bilder_sync_setzen(&v, true).unwrap();
        let ordner = v.path(FOLDER).join(BILDER);
        std::fs::create_dir_all(&ordner).unwrap();

        let mut gross_anhang = png(800);
        gross_anhang.resize(SCREENSHOT_MAX_BYTES + 1024, 0);
        let mut f = fb("Text bleibt erhalten");
        f.screenshot = Some(png(800));
        f.anhaenge = vec![gross_anhang];

        // Vault root read-only: initial `sichere_ignore` is a no-op (`neu == alt`), images are
        // written into writable `bilder/`, then the post-write `sichere_ignore` fails on atomic write.
        std::fs::set_permissions(v.root(), std::fs::Permissions::from_mode(0o555)).unwrap();
        let res = speichere(&v, &f);
        std::fs::set_permissions(v.root(), std::fs::Permissions::from_mode(0o755)).unwrap();

        let pfad = res.unwrap();
        let doc = frontmatter::read(&pfad).unwrap();
        assert!(doc.get_str("screenshot").is_none());
        assert!(doc.meta.get("anhaenge").is_none());
        assert!(
            doc.get_str("screenshot_hinweis")
                .is_some_and(|h| h.contains(".gitignore")),
            "hint must mention .gitignore failure"
        );
        let uebrig: Vec<_> = std::fs::read_dir(&ordner)
            .unwrap()
            .filter_map(std::result::Result::ok)
            .collect();
        assert!(
            uebrig.is_empty(),
            "no unignored images may remain on disk after sichere_ignore fails"
        );
    }

    #[test]
    fn extern_flag_defaults_to_false_and_separates_public_from_private() {
        let (_d, v) = vault();
        let privat_pfad = speichere(&v, &fb("Nur lokal")).unwrap();
        let privat_doc = frontmatter::read(&privat_pfad).unwrap();
        assert!(!privat_doc.meta.contains_key("extern"));

        let mut oeffentlich = fb("Fuer GitHub");
        oeffentlich.ist_extern = true;
        let extern_pfad = speichere(&v, &oeffentlich).unwrap();
        let extern_doc = frontmatter::read(&extern_pfad).unwrap();
        assert_eq!(
            extern_doc.meta.get("extern").and_then(Value::as_bool),
            Some(true)
        );

        let liste = feedback_liste(&v).unwrap();
        let e_privat = liste.iter().find(|e| e.titel == "Nur lokal").unwrap();
        let e_extern = liste.iter().find(|e| e.titel == "Fuer GitHub").unwrap();
        assert!(!e_privat.ist_extern);
        assert!(e_extern.ist_extern);

        // JSON omits `extern` for private entries and keeps `extern: true` for public ones.
        let privat_json = serde_json::to_value(e_privat).unwrap();
        assert!(privat_json.get("extern").is_none());
        let extern_json = serde_json::to_value(e_extern).unwrap();
        assert_eq!(
            extern_json
                .get("extern")
                .and_then(serde_json::Value::as_bool),
            Some(true)
        );
    }

    #[test]
    fn rueckmeldung_gewuenscht_roundtrips_and_is_omitted_when_false() {
        let (_d, v) = vault();
        let ohne_pfad = speichere(&v, &fb("Main entscheidet")).unwrap();
        assert!(!frontmatter::read(&ohne_pfad)
            .unwrap()
            .meta
            .contains_key("rueckmeldung_gewuenscht"));

        let mut mit = fb("Bitte A/B/C zeigen");
        mit.rueckmeldung_gewuenscht = true;
        let mit_doc = frontmatter::read(&speichere(&v, &mit).unwrap()).unwrap();
        assert_eq!(
            mit_doc
                .meta
                .get("rueckmeldung_gewuenscht")
                .and_then(Value::as_bool),
            Some(true)
        );
        assert_eq!(mit_doc.meta.get("schema").and_then(Value::as_u64), Some(1));

        let liste = feedback_liste(&v).unwrap();
        let e_ohne = liste
            .iter()
            .find(|e| e.titel == "Main entscheidet")
            .unwrap();
        let e_mit = liste
            .iter()
            .find(|e| e.titel == "Bitte A/B/C zeigen")
            .unwrap();
        assert!(!e_ohne.rueckmeldung_gewuenscht);
        assert!(e_mit.rueckmeldung_gewuenscht);
        let json_ohne = serde_json::to_value(e_ohne).unwrap();
        assert!(json_ohne.get("rueckmeldung_gewuenscht").is_none());
        assert_eq!(
            serde_json::to_value(e_mit).unwrap()["rueckmeldung_gewuenscht"],
            serde_json::Value::Bool(true)
        );
    }

    #[test]
    fn old_markdown_without_rueckmeldung_gewuenscht_reads_as_false() {
        let (_d, v) = vault();
        schreibe_md(
            &v,
            "01JD0000000000000000000020-alt.md",
            "---\nid: 01JD0000000000000000000020\ntyp: feedback\nschema: 1\ntitel: Alt\n---\nText\n",
        );
        let liste = feedback_liste(&v).unwrap();
        assert!(!liste[0].rueckmeldung_gewuenscht);
    }

    #[test]
    fn feedback_liste_reads_old_markdown_without_extern_as_private() {
        let (_d, v) = vault();
        schreibe_md(
            &v,
            "01JD0000000000000000000010-alt.md",
            "---\nid: 01JD0000000000000000000010\ntyp: feedback\nschema: 1\ntitel: Alt ohne extern\n---\nText\n",
        );
        schreibe_md(
            &v,
            "01JD0000000000000000000011-ext.md",
            "---\nid: 01JD0000000000000000000011\ntyp: feedback\nschema: 1\ntitel: Mit extern\nextern: true\nquelle: sprache\n---\nText\n",
        );
        let liste = feedback_liste(&v).unwrap();
        let alt = liste
            .iter()
            .find(|e| e.id == "01JD0000000000000000000010")
            .unwrap();
        let ext = liste
            .iter()
            .find(|e| e.id == "01JD0000000000000000000011")
            .unwrap();
        assert!(!alt.ist_extern);
        assert!(ext.ist_extern);
    }

    #[test]
    fn feedback_liste_recognizes_closed_status_variants_and_screenshot_path() {
        let (_d, v) = vault();
        schreibe_md(
            &v,
            "01JD0000000000000000000020-closed.md",
            "---\nid: 01JD0000000000000000000020\ntyp: feedback\nschema: 1\ntitel: Geschlossen\nstatus: Geschlossen\nscreenshot: bilder/01JD0000000000000000000020.png\n---\nVoller Text\n",
        );
        schreibe_md(
            &v,
            "01JD0000000000000000000021-flag.md",
            "---\nid: 01JD0000000000000000000021\ntyp: feedback\nschema: 1\ntitel: Abgehakt\nerledigt: true\n---\nAlt\n",
        );
        schreibe_md(
            &v,
            "01JD0000000000000000000022-duplikat.md",
            "---\nid: 01JD0000000000000000000022\ntyp: feedback\nschema: 1\ntitel: Doppelt\nstatus: duplikat\n---\nDoppelt\n",
        );
        let liste = feedback_liste(&v).unwrap();
        let closed = liste
            .iter()
            .find(|e| e.id == "01JD0000000000000000000020")
            .unwrap();
        let flag = liste
            .iter()
            .find(|e| e.id == "01JD0000000000000000000021")
            .unwrap();
        let dup = liste
            .iter()
            .find(|e| e.id == "01JD0000000000000000000022")
            .unwrap();
        assert_eq!(closed.status, FeedbackStatus::Erledigt);
        assert_eq!(
            closed.screenshot.as_deref(),
            Some("bilder/01JD0000000000000000000020.png")
        );
        assert_eq!(flag.status, FeedbackStatus::Erledigt);
        assert_eq!(dup.status, FeedbackStatus::Verworfen);
    }
}
