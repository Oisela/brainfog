//! The notes area: whole pages the learner writes, as Markdown files in `notizen/`.
//!
//! `notiz` knows the one note a topic shows next to it; this module knows all notes: the list,
//! one page by its ID, saving, titles, the references in the frontmatter and deleting. Both
//! write the same files (`docs/format/notizen.md`).
//!
//! - Saving replaces only the text below the frontmatter, every byte of the frontmatter stays,
//!   so Obsidian, git and hand-written fields are not disturbed. It is refused when the text in
//!   the file is no longer the one the editor started from (see [`speichern`]).
//! - Links to knowledge nodes in the text also land in `knoten`, so the brain finds them without
//!   reading every text. Nothing removes an entry here except [`zuordnen`].
//! - Deleting moves the file to `papierkorb/notizen/`, where no reader of objects looks. The
//!   text stays in the vault and in the git history, and the move can be undone.

use std::collections::HashMap;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

use serde::Serialize;
use serde_yaml::Value;

use crate::atomic::{self, write_atomic};
use crate::backup::fnv1a;
use crate::bearbeiten::{self, setze_zeilen, Aenderung};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::notiz::{self, hat_konfliktmarken, relativ};
use crate::objekte::{self, DoppelteId, Typ};
use crate::ordner::{self, NotizOrdner};
use crate::slug::file_name;
use crate::uebersicht::Kaputt;
use crate::{Id, Vault};

/// Where deleted notes go, relative to the vault root.
pub const PAPIERKORB: &str = "papierkorb/notizen";
/// Where spoken thoughts land. Only a place to look in Obsidian: programs go by `gedanke`.
pub const GEDANKEN: &str = "notizen/gedanken";
/// Longer titles only get cut off in the list.
const GEDANKE_TITEL_MAX: usize = 60;

/// One note in the list. `text` comes along because the list searches it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NotizZeile.ts"))]
pub struct NotizZeile {
    pub id: Id,
    pub titel: String,
    /// Relative to the vault root, with `/`.
    pub pfad: String,
    pub fach: Option<Id>,
    pub themen: Vec<Id>,
    pub knoten: Vec<Id>,
    /// The Markdown body, line endings LF.
    pub text: String,
    /// When the file last changed, ISO with time zone. A local fact, never stored.
    pub geaendert: Option<String>,
    /// A spoken thought (`gedanke: true`), collected in one place of the list.
    pub gedanke: bool,
    /// When a thought was spoken, ISO with time zone; other notes have none.
    pub erstellt: Option<String>,
}

/// All notes of the vault. Files that cannot be shown stand in `kaputt`, one broken file must
/// not hide the rest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NotizListe.ts"))]
pub struct NotizListe {
    pub notizen: Vec<NotizZeile>,
    pub papierkorb: Vec<NotizZeile>,
    pub kaputt: Vec<Kaputt>,
    /// The real folders below `notizen/`, also the empty ones.
    pub ordner: Vec<NotizOrdner>,
    /// IDs that several notes claim; each of those notes stands in `notizen`.
    pub doppelte: Vec<DoppelteId>,
    /// The folder of each subject, the rule of `ordner::zu_fach`: nearest the top, by path among equals.
    pub fach_ordner: std::collections::BTreeMap<Id, String>,
}

/// One note as a page. `stand` identifies the text; [`speichern`] needs it back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NotizSeite.ts"))]
pub struct NotizSeite {
    pub id: Id,
    pub titel: String,
    pub pfad: String,
    pub text: String,
    pub stand: String,
    pub fach: Option<Id>,
    pub themen: Vec<Id>,
    pub knoten: Vec<Id>,
}

/// The title a page without a title still has (`notizen::anlegen_in` with this name, as the app
/// creates a page); the first words of the text replace it.
pub const OHNE_TITEL: &str = "Ohne Titel";

/// Localized default title for an untitled note (`"Untitled"` for English, otherwise [`OHNE_TITEL`]).
pub fn ohne_titel(sprache: &str) -> &'static str {
    if crate::error::ist_englisch(sprache) {
        "Untitled"
    } else {
        OHNE_TITEL
    }
}

/// The title of a page from its own text (ST2): the first Markdown heading (`# …`, any level),
/// else the first line with words, without list and quote marks. `None` for an empty text. Cut at
/// a word like a thought's title when it is long. Program, not model, and no field of its own:
/// Markdown has headings.
pub fn titel_aus_text(text: &str) -> Option<String> {
    let mut im_code = false;
    let mut erste_zeile = None;
    for zeile in text.lines().map(str::trim) {
        if zeile.starts_with("```") || zeile.starts_with("~~~") {
            im_code = !im_code;
            continue;
        }
        if im_code || zeile.is_empty() {
            continue;
        }
        let ohne = zeile.trim_start_matches('#');
        let ebene = zeile.len() - ohne.len();
        if (1..=6).contains(&ebene) && ohne.starts_with(char::is_whitespace) {
            let titel = ohne.trim().trim_end_matches('#').trim();
            if !titel.is_empty() {
                return Some(gekuerzt(titel));
            }
            continue;
        }
        if erste_zeile.is_none() {
            let wort = zeile.trim_start_matches(['>', '-', '*', '+', ' ']).trim();
            if !wort.is_empty() {
                erste_zeile = Some(wort.to_string());
            }
        }
    }
    erste_zeile.map(|z| gekuerzt(&z))
}

fn gekuerzt(satz: &str) -> String {
    if satz.chars().count() <= GEDANKE_TITEL_MAX {
        return satz.to_string();
    }
    let schnitt: String = satz.chars().take(GEDANKE_TITEL_MAX).collect();
    let ende = schnitt
        .rfind(char::is_whitespace)
        .filter(|&e| e > 0)
        .unwrap_or(schnitt.len());
    format!("{}…", schnitt[..ende].trim_end())
}

/// What saving did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NotizGespeichert.ts"))]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum NotizGespeichert {
    /// The text is in the file; `stand` is the new state, `knoten` the list after the save
    /// (links in the text add to it).
    Ok { stand: String, knoten: Vec<Id> },
    /// Nothing was written: the file holds another text than the one the editor started from.
    Geaendert { text: String, stand: String },
}

/// What moving a note did, all that is needed to take it back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NotizVerschoben.ts"))]
pub struct NotizVerschoben {
    pub id: Id,
    /// The new path, relative to the vault root.
    pub pfad: String,
    /// The folder it came from, relative to `notizen/`; empty for `notizen/` itself.
    pub von: String,
    /// The subject this move gave the note. `None` if `fach` was not touched.
    pub fach: Option<Id>,
}

/// A place a `[[id|Titel]]` link can lead to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VerweisZiel.ts"))]
pub struct VerweisZiel {
    pub id: Id,
    /// What a link names as its target: `<id>-<slug>`, the file name Obsidian looks for, or the
    /// bare ID for a file that is named otherwise.
    pub link: String,
    /// `notiz`, `lektion`, `knoten` or `thema`.
    pub art: String,
    pub titel: String,
    /// The core statement of a node; `None` for the other kinds.
    pub aussage: Option<String>,
    pub fach: Option<Id>,
    /// The topic of a lesson.
    pub thema: Option<Id>,
}

/// Identifies a text. Not for security: a concurrent change has to be noticed, nothing else.
pub(crate) fn stand_von(text: &str) -> String {
    format!("{:016x}", fnv1a(text.replace("\r\n", "\n").as_bytes()))
}

/// Text entries of a list field; other entries are left out.
fn texte(doc: &Document, key: &str) -> Vec<String> {
    doc.meta
        .get(key)
        .and_then(Value::as_sequence)
        .map(|l| {
            l.iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn ids(doc: &Document, key: &str) -> Vec<Id> {
    texte(doc, key)
        .iter()
        .filter_map(|s| s.parse().ok())
        .collect()
}

fn fach_von(doc: &Document) -> Option<Id> {
    doc.get_str("fach").and_then(|s| s.trim().parse().ok())
}

fn body_lf(doc: &Document) -> String {
    doc.body.replace("\r\n", "\n")
}

fn zeile_von(vault: &Vault, path: &Path, doc: &Document, id: Id) -> NotizZeile {
    let geaendert = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .map(|t| chrono::DateTime::<chrono::Local>::from(t).to_rfc3339());
    NotizZeile {
        id,
        titel: doc.get_str("titel").unwrap_or_default().to_string(),
        pfad: relativ(vault, path),
        fach: fach_von(doc),
        themen: ids(doc, "themen"),
        knoten: ids(doc, "knoten"),
        text: body_lf(doc),
        geaendert,
        gedanke: ist_gedanke(doc),
        erstellt: doc.get_str("erstellt").map(str::to_string),
    }
}

fn seite_von(vault: &Vault, path: &Path, doc: &Document, id: Id) -> NotizSeite {
    NotizSeite {
        id,
        titel: doc.get_str("titel").unwrap_or_default().to_string(),
        pfad: relativ(vault, path),
        text: body_lf(doc),
        stand: stand_von(&doc.body),
        fach: fach_von(doc),
        themen: ids(doc, "themen"),
        knoten: ids(doc, "knoten"),
    }
}

fn ist_notiz(doc: &Document) -> Option<Id> {
    doc.id().filter(|_| doc.get_str("typ") == Some("notiz"))
}

/// The assignment of a text in "Schreiben" is a note file too (so Claude reads it like any note),
/// but it belongs to its text: it must not show up in the notes list, the graph or as a link target.
fn ist_auftrag(doc: &Document) -> bool {
    doc.meta.contains_key("auftrag_zu")
}

fn ist_gedanke(doc: &Document) -> bool {
    doc.meta.get("gedanke").and_then(Value::as_bool) == Some(true)
}

fn zeilen_in(
    vault: &Vault,
    dir: &Path,
    kaputt: Option<&mut Vec<Kaputt>>,
) -> Result<Vec<NotizZeile>> {
    let mut dateien = Vec::new();
    objekte::collect(dir, &mut dateien)?;
    // By file name, not by path: the order must not depend on the folder a note lies in, the
    // brain and the chronicle read the notes in this order.
    dateien.sort_by(|a, b| a.file_name().cmp(&b.file_name()).then_with(|| a.cmp(b)));
    let mut gemeldet = Vec::new();
    let mut zeilen = Vec::new();
    for path in dateien {
        // A folder's description is no note, and if it broke there is no note to miss either.
        // A note that only has this name stays a note.
        let beschreibt_ordner = ordner::ist_datei(&path);
        match frontmatter::read(&path) {
            Ok(doc) => match ist_notiz(&doc) {
                Some(_) if ist_auftrag(&doc) => {}
                Some(id) => zeilen.push(zeile_von(vault, &path, &doc, id)),
                None if beschreibt_ordner => {}
                None => gemeldet.push(Kaputt {
                    pfad: relativ(vault, &path),
                    grund: "keine Notiz: Es fehlen `id` oder `typ: notiz` im Frontmatter.".into(),
                }),
            },
            Err(_) if beschreibt_ordner => {}
            Err(e) => {
                let konflikt = std::fs::read(&path)
                    .is_ok_and(|roh| hat_konfliktmarken(&String::from_utf8_lossy(&roh)));
                gemeldet.push(Kaputt {
                    pfad: relativ(vault, &path),
                    grund: if konflikt {
                        "hat Konfliktmarken aus dem Sync.".into()
                    } else {
                        e.to_string()
                    },
                });
            }
        }
    }
    if let Some(k) = kaputt {
        *k = gemeldet;
    }
    Ok(zeilen)
}

/// All notes, the deleted ones apart. Sorted by file name, that is by age.
pub fn liste(vault: &Vault) -> Result<NotizListe> {
    let mut kaputt = Vec::new();
    let notizen = zeilen_in(vault, &vault.path("notizen"), Some(&mut kaputt))?;
    let papierkorb = zeilen_in(vault, &vault.path(PAPIERKORB), None)?;
    let doppelte = objekte::doppelte(notizen.iter().map(|n| (n.id, n.pfad.clone())));
    let ordner = ordner::alle(vault)?;
    let fach_ordner = ordner::faecher_ordner(&ordner);
    Ok(NotizListe {
        notizen,
        papierkorb,
        kaputt,
        ordner,
        doppelte,
        fach_ordner,
    })
}

fn lies_doc_gecacht(path: &Path) -> Option<Document> {
    let bytes = crate::datei_cache::lies_bytes_pfad(path).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    frontmatter::parse(&text).ok()
}

fn notiz_pfad_puffer() -> &'static Mutex<HashMap<(PathBuf, Id), PathBuf>> {
    static PUFFER: OnceLock<Mutex<HashMap<(PathBuf, Id), PathBuf>>> = OnceLock::new();
    PUFFER.get_or_init(Mutex::default)
}

/// The note with this ID below `dir`. The file name is only a hint (a hand-made file can be
/// called anything), so a miss there falls back to reading every note.
fn finde(dir: &Path, id: Id) -> Result<Option<(PathBuf, Document)>> {
    let mut dateien = Vec::new();
    objekte::collect(dir, &mut dateien)?;
    let prefix = id.to_string();
    let hat_prefix = |p: &Path| {
        p.file_name().is_some_and(|n| {
            n.to_string_lossy()
                .to_ascii_uppercase()
                .starts_with(&prefix)
        })
    };
    dateien.sort_by_key(|p| !hat_prefix(p));
    for path in dateien {
        if let Ok(doc) = frontmatter::read(&path) {
            if ist_notiz(&doc) == Some(id) {
                // Warm the LRU cache only for the matched note so a fallback scan never evicts others.
                let _ = crate::datei_cache::lies_bytes_pfad(&path);
                return Ok(Some((path, doc)));
            }
        }
    }
    Ok(None)
}

fn nicht_gefunden(id: Id) -> Error {
    Error::InvalidObject(format!("no notiz with id {id}"))
}

fn finde_notiz(vault: &Vault, id: Id) -> Result<(PathBuf, Document)> {
    let notizen_dir = vault.path("notizen");
    let schluessel = (vault.root().to_path_buf(), id);
    let gemerkt = notiz_pfad_puffer()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(&schluessel)
        .cloned();
    if let Some(path) = gemerkt {
        if path.starts_with(&notizen_dir) {
            if let Some(doc) = lies_doc_gecacht(&path) {
                if ist_notiz(&doc) == Some(id) {
                    return Ok((path, doc));
                }
            }
        }
        notiz_pfad_puffer()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&schluessel);
    }
    let (path, doc) = finde(&notizen_dir, id)?.ok_or_else(|| nicht_gefunden(id))?;
    let mut p = notiz_pfad_puffer()
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if p.len() >= 256 {
        p.clear();
    }
    p.insert(schluessel, path.clone());
    Ok((path, doc))
}

/// The note as a page; an error if there is no such note.
pub fn lesen(vault: &Vault, id: Id) -> Result<NotizSeite> {
    let (path, doc) = finde_notiz(vault, id)?;
    Ok(seite_von(vault, &path, &doc, id))
}

/// `roh` with `text` as the body; the frontmatter stays byte for byte. `None` without a closed
/// frontmatter.
fn mit_text(roh: &str, text: &str) -> Option<String> {
    let rest = roh.strip_prefix('\u{feff}').unwrap_or(roh);
    let mut laenge = roh.len() - rest.len();
    let mut zeilen = rest.split_inclusive('\n');
    let erste = zeilen.next()?;
    if erste.trim_end() != "---" {
        return None;
    }
    laenge += erste.len();
    for zeile in zeilen {
        laenge += zeile.len();
        if zeile.trim_end() == "---" {
            let kopf = &roh[..laenge];
            let umbruch = if kopf.ends_with('\n') { "" } else { "\n" };
            return Some(format!("{kopf}{umbruch}{text}"));
        }
    }
    None
}

/// The object a link points at; `inhalt` is what stands between `[[` and `]]`. Both forms are one:
/// `<id>|Titel`, as models write it, and `<id>-<slug>|Titel`, what the program stores because
/// Obsidian resolves links by file name, each also with a path in front, as Obsidian may add
/// it. The ID is the first 26 characters of the last path part, and it is the only thing that
/// counts: the slug may be out of date. `app/src/markdown/link-ziel.ts` is the same rule, both
/// are held to `docs/format/link-ziele.json`.
pub fn link_ziel(inhalt: &str) -> Option<Id> {
    let ziel = inhalt.split('|').next()?.trim();
    let teil = ziel.rsplit('/').next()?;
    let id = teil.get(..26)?;
    // A word that merely starts like an ID goes on after it; and the first character of a ULID
    // only holds three bits, the parser would drop the rest without a word.
    let endet = !teil[26..].starts_with(char::is_alphanumeric);
    (endet && matches!(id.as_bytes()[0], b'0'..=b'7'))
        .then(|| id.parse().ok())
        .flatten()
}

/// Where in `text` a link stands: the range between `[[` and `]]`, in reading order. Code does
/// not count, a link shown as an example is no link.
pub(crate) fn link_stellen(text: &str) -> Vec<Range<usize>> {
    let mut out = Vec::new();
    let mut zaun: Option<&str> = None;
    let mut zeilenanfang = 0;
    for zeile in text.split_inclusive('\n') {
        let anfang = zeilenanfang;
        zeilenanfang += zeile.len();
        let t = zeile.trim_start();
        if let Some(z) = zaun {
            if t.starts_with(z) {
                zaun = None;
            }
            continue;
        }
        if let Some(z) = ["```", "~~~"].into_iter().find(|z| t.starts_with(z)) {
            zaun = Some(z);
            continue;
        }
        // Between backticks is inline code: every second piece.
        let mut teil_anfang = anfang;
        for (i, teil) in zeile.split('`').enumerate() {
            if i % 2 == 0 {
                let mut pos = 0;
                while let Some(a) = teil[pos..].find("[[") {
                    let innen = pos + a + 2;
                    let Some(e) = teil[innen..].find("]]") else {
                        break;
                    };
                    out.push(teil_anfang + innen..teil_anfang + innen + e);
                    pos = innen + e + 2;
                }
            }
            teil_anfang += teil.len() + 1;
        }
    }
    out
}

/// The targets of `[[id|Titel]]` links, each once, in reading order. Code does not count.
pub fn verweise(text: &str) -> Vec<Id> {
    let mut out = Vec::new();
    for stelle in link_stellen(text) {
        if let Some(id) = link_ziel(&text[stelle]) {
            if !out.contains(&id) {
                out.push(id);
            }
        }
    }
    out
}

/// All notes in `notizen` that link to `id`. Code blocks do not count.
pub fn rueckverweise(notizen: &[NotizZeile], id: Id) -> Vec<&NotizZeile> {
    notizen
        .iter()
        .filter(|n| n.id != id && verweise(&n.text).contains(&id))
        .collect()
}

/// `true` for a file the program does not rewrite: an import brings it back the way it was, and
/// a held-back exam stays as it is.
fn gesperrt(doc: &Document) -> bool {
    doc.meta.contains_key("herkunft") || crate::altpruefung::verdeckt(doc)
}

/// A title as it can stand in a link.
fn link_titel(titel: &str) -> String {
    titel
        .split(|c: char| c.is_whitespace() || matches!(c, '[' | ']' | '|'))
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// `text` with the file name in every link that only names an ID: `[[<id>|Titel]]` becomes
/// `[[<id>-<slug>|Titel]]`, and Obsidian can follow it. Nobody has to write it that way, models
/// keep to the short form. A link with a path or a slug stays exactly as it is, and so does one
/// whose target is unknown or has a file name without its ID. Without such a link nothing walks
/// the vault: this runs on every pause in typing.
fn links_mit_slug(vault: &Vault, text: &str) -> Result<String> {
    let nackt: Vec<(Range<usize>, Id)> = link_stellen(text)
        .into_iter()
        .filter_map(|stelle| {
            let ziel = text[stelle.clone()].split('|').next()?;
            let id = ziel
                .trim()
                .parse::<Id>()
                .ok()
                .filter(|_| ziel.trim().len() == 26)?;
            Some((stelle, id))
        })
        .collect();
    if nackt.is_empty() {
        return Ok(text.to_string());
    }
    let dateien = objekte::dateinamen(vault)?;
    let mut neu = String::with_capacity(text.len());
    let mut bis = 0;
    for (stelle, id) in nackt {
        let Some(name) = dateien.get(&id) else {
            continue;
        };
        neu.push_str(&text[bis..stelle.start]);
        neu.push_str(name);
        match text[stelle.clone()].split_once('|') {
            Some((_, titel)) => {
                neu.push('|');
                neu.push_str(titel);
            }
            // Obsidian would show the file name, the title is what the reader wants.
            None => {
                let titel = objekte::find(vault, id)?.map(|o| link_titel(o.titel()));
                if let Some(t) = titel.filter(|t| !t.is_empty()) {
                    neu.push('|');
                    neu.push_str(&t);
                }
            }
        }
        bis = stelle.end;
    }
    neu.push_str(&text[bis..]);
    Ok(neu)
}

/// The text of the note `doc` as it is stored.
pub(crate) fn text_zum_speichern(vault: &Vault, doc: &Document, text: &str) -> Result<String> {
    if gesperrt(doc) {
        return Ok(text.to_string());
    }
    links_mit_slug(vault, text)
}

/// A whole file as the bridge received it: the links in its body with their file names, the
/// frontmatter byte for byte. Models keep writing `[[id|Titel]]`, the file still works in Obsidian.
pub fn datei_mit_slugs(vault: &Vault, roh: &str) -> Result<String> {
    let doc = frontmatter::parse(roh).map_err(Error::InvalidObject)?;
    let text = text_zum_speichern(vault, &doc, &doc.body)?;
    Ok(match mit_text(roh, &text) {
        Some(neu) if text != doc.body => neu,
        _ => roh.to_string(),
    })
}

/// IDs of the node files, by file name. Saving runs on every pause in typing, so this must not
/// read the vault; a misnamed node is simply not picked up from a link.
fn knoten_dateien(vault: &Vault) -> Result<Vec<Id>> {
    let mut dateien = Vec::new();
    objekte::collect(&vault.path("knoten"), &mut dateien)?;
    Ok(dateien
        .iter()
        .filter_map(|p| p.file_name()?.to_str()?.get(..26)?.parse().ok())
        .collect())
}

/// The `knoten` entries a text adds to `doc`: linked nodes that are not listed yet.
pub(crate) fn neue_knoten(vault: &Vault, doc: &Document, text: &str) -> Result<Vec<Id>> {
    let links = verweise(text);
    if links.is_empty() {
        return Ok(Vec::new());
    }
    let bekannt = ids(doc, "knoten");
    let dateien = knoten_dateien(vault)?;
    Ok(links
        .into_iter()
        .filter(|id| !bekannt.contains(id) && dateien.contains(id))
        .collect())
}

/// `doc`'s `knoten` with `neu` added; entries that are no ID stay as they are.
pub(crate) fn knoten_mit(doc: &Document, neu: &[Id]) -> Vec<String> {
    let mut alle = texte(doc, "knoten");
    alle.extend(neu.iter().map(Id::to_string));
    alle
}

fn liste_yaml(eintraege: &[String]) -> (String, Value) {
    (
        format!("[{}]", eintraege.join(", ")),
        Value::Sequence(eintraege.iter().map(|s| s.as_str().into()).collect()),
    )
}

/// Saves the text of the page. `stand` is what [`lesen`] or the last save returned: if the file
/// holds another text by now (Obsidian, a sync), nothing is written and the answer carries that
/// text, so neither side is lost. Only the body changes; line endings become LF, and links get
/// their file names, so `stand` can belong to a text that differs from `text` in these.
pub fn speichern(vault: &Vault, id: Id, text: &str, stand: &str) -> Result<NotizGespeichert> {
    let text = text.replace("\r\n", "\n");
    let _guard = notiz::sperre(vault)?;
    let (path, doc) = finde_notiz(vault, id)?;
    let text = text_zum_speichern(vault, &doc, &text)?;
    let jetzt = stand_von(&doc.body);
    if jetzt != stand && body_lf(&doc) != text {
        return Ok(NotizGespeichert::Geaendert {
            text: body_lf(&doc),
            stand: jetzt,
        });
    }
    let roh = std::fs::read_to_string(&path).map_err(io(&path))?;
    let neu = mit_text(&roh, &text)
        .ok_or_else(|| Error::InvalidObject(format!("{} has no frontmatter", path.display())))?;
    if neu != roh {
        write_atomic(&path, neu.as_bytes())?;
    }
    // ST2: the title follows the text while it is still the one the text gave (or none yet). A title
    // he gave by hand, or a thought's, differs from it and stays.
    let alt = doc.get_str("titel").unwrap_or_default().trim();
    let folgt = alt.is_empty()
        || alt == OHNE_TITEL
        || titel_aus_text(&body_lf(&doc)).as_deref() == Some(alt);
    if let Some(titel) = titel_aus_text(&text).filter(|t| folgt && t != alt) {
        if let Ok((yaml, titel)) = bearbeiten::titel_yaml(&titel) {
            setze_zeilen(
                &path,
                &[("titel", Some((yaml, Value::String(titel))))],
                false,
                false,
            )?;
        }
    }
    let neue = neue_knoten(vault, &doc, &text)?;
    let mut knoten = ids(&doc, "knoten");
    if !neue.is_empty() {
        let zeile = liste_yaml(&knoten_mit(&doc, &neue));
        setze_zeilen(&path, &[("knoten", Some(zeile))], false, true)?;
        knoten.extend(neue);
    }
    Ok(NotizGespeichert::Ok {
        stand: stand_von(&text),
        knoten,
    })
}

/// Changes the title; the file name stays (objects are found by ID).
pub fn titel_setzen(vault: &Vault, id: Id, titel: &str) -> Result<()> {
    let (yaml, titel) = bearbeiten::titel_yaml(titel)?;
    let _guard = notiz::sperre(vault)?;
    let (path, _) = finde_notiz(vault, id)?;
    // Only `titel` changes, and `titel_yaml` holds its rule; `felder::notiz_pruefen` has none.
    setze_zeilen(
        &path,
        &[("titel", Some((yaml, Value::String(titel))))],
        false,
        false,
    )?;
    Ok(())
}

fn objekt_vom_typ(vault: &Vault, id: Id, typ: Typ) -> Result<objekte::Objekt> {
    objekte::find(vault, id)?
        .filter(|o| o.doc.get_str("typ") == Some(typ.as_str()))
        .ok_or_else(|| Error::InvalidObject(format!("no {typ} with id {id}")))
}

/// `fach`, or for a note about one or more topics the subject of the first; every ID checked.
fn pruefe_bezuege(
    vault: &Vault,
    fach: Option<Id>,
    themen: &[Id],
    knoten: &[Id],
) -> Result<Option<Id>> {
    if let Some(f) = fach {
        objekt_vom_typ(vault, f, Typ::Fach)?;
    }
    let mut vom_thema = None;
    for t in themen {
        let thema = objekt_vom_typ(vault, *t, Typ::Thema)?;
        vom_thema = vom_thema.or_else(|| fach_von(&thema.doc));
    }
    for k in knoten {
        objekt_vom_typ(vault, *k, Typ::Knoten)?;
    }
    Ok(fach.or(vom_thema))
}

/// Whether a note about exactly one topic has to be a page of its own, because that topic
/// already has its note. A conflicted note counts as there: better one page more than a second
/// note that hides it.
fn wird_seite(vault: &Vault, id: Option<Id>, themen: &[Id]) -> Result<bool> {
    let [thema] = themen else { return Ok(false) };
    match notiz::notiz_lesen(vault, *thema) {
        Ok(Some(n)) => Ok(Some(n.id) != id),
        Ok(None) => Ok(false),
        Err(Error::NotizKonflikt(_)) => Ok(true),
        Err(e) => Err(e),
    }
}

/// Creates a note, complete with one write. A note about one topic becomes that topic's note,
/// unless it has one: then this is a further page about it (`seite: true`).
pub fn anlegen(
    vault: &Vault,
    titel: &str,
    fach: Option<Id>,
    themen: &[Id],
    knoten: &[Id],
) -> Result<NotizSeite> {
    anlegen_in(vault, titel, "", fach, themen, knoten)
}

/// The subject a folder hands on. A stale ID in `ordner.md` is simply none, the folder must not
/// get in the way of a note.
fn fach_des_ordners(vault: &Vault, pfad: &str) -> Option<Id> {
    ordner::fach_von(vault, pfad).filter(|f| objekt_vom_typ(vault, *f, Typ::Fach).is_ok())
}

/// [`anlegen`] in a folder (relative to `notizen/`, empty for `notizen/` itself). The folder's
/// subject is the last choice, after the one given and that of the topics.
pub fn anlegen_in(
    vault: &Vault,
    titel: &str,
    ablage: &str,
    fach: Option<Id>,
    themen: &[Id],
    knoten: &[Id],
) -> Result<NotizSeite> {
    let (_, titel) = bearbeiten::titel_yaml(titel)?;
    let fach =
        pruefe_bezuege(vault, fach, themen, knoten)?.or_else(|| fach_des_ordners(vault, ablage));
    let _guard = notiz::sperre(vault)?;
    let dir = ordner::ziel(vault, ablage, false)?;
    let id = Id::new();
    let mut doc = Document::new(id, "notiz", &titel);
    if let Some(f) = fach {
        doc.set("fach", f.to_string());
    }
    let als_liste = |l: &[Id]| Value::Sequence(l.iter().map(|i| i.to_string().into()).collect());
    if !themen.is_empty() {
        doc.set("themen", als_liste(themen));
    }
    if !knoten.is_empty() {
        doc.set("knoten", als_liste(knoten));
    }
    if wird_seite(vault, None, themen)? {
        doc.set("seite", true);
    }
    let path = dir.join(file_name(&id, &titel));
    frontmatter::write(&path, &doc)?;
    Ok(seite_von(vault, &path, &doc, id))
}

/// What a note refers to.
#[derive(Debug, Clone, Copy, Default)]
pub struct Bezuege<'a> {
    pub fach: Option<Id>,
    pub themen: &'a [Id],
    pub knoten: &'a [Id],
}

/// The page a tutor session leaves, complete with one write. It always is a further page of its
/// topic (`seite: true`): the note of a topic stays the learner's own, and the first session on
/// a topic must not take that place. `sitzung` and `ki` say where the text comes from.
pub fn anlegen_aus_sitzung(
    vault: &Vault,
    titel: &str,
    text: &str,
    bezuege: Bezuege,
    sitzung: Id,
) -> Result<NotizSeite> {
    let felder = [
        ("sitzung", sitzung.to_string()),
        ("ki", "ungeprueft".to_string()),
    ];
    anlegen_mit_text(vault, titel, text, bezuege, &felder)
}

/// A note that starts with its text, complete with one write. `felder` say where it comes from.
pub(crate) fn anlegen_mit_text(
    vault: &Vault,
    titel: &str,
    text: &str,
    bezuege: Bezuege,
    felder: &[(&str, String)],
) -> Result<NotizSeite> {
    let (_, titel) = bearbeiten::titel_yaml(titel)?;
    let Bezuege {
        fach,
        themen,
        knoten,
    } = bezuege;
    let fach = pruefe_bezuege(vault, fach, themen, knoten)?;
    let _guard = notiz::sperre(vault)?;
    let id = Id::new();
    let mut doc = Document::new(id, "notiz", &titel);
    if let Some(f) = fach {
        doc.set("fach", f.to_string());
    }
    let als_liste = |l: &[Id]| Value::Sequence(l.iter().map(|i| i.to_string().into()).collect());
    if !themen.is_empty() {
        doc.set("themen", als_liste(themen));
        doc.set("seite", true);
    }
    if !knoten.is_empty() {
        doc.set("knoten", als_liste(knoten));
    }
    for (name, wert) in felder {
        doc.set(name, wert.as_str());
    }
    doc.body = links_mit_slug(vault, &text.replace("\r\n", "\n"))?;
    let path = vault.path("notizen").join(file_name(&id, &titel));
    frontmatter::write(&path, &doc)?;
    Ok(seite_von(vault, &path, &doc, id))
}

/// The title of a thought: its first sentence, cut at a word if that is long. Program, not
/// model: a title has to exist the moment the thought is stored, and the words are the learner's.
pub fn gedanke_titel(text: &str) -> String {
    let satz = text
        .split(['.', '!', '?', '\n'])
        .map(str::trim)
        .find(|s| !s.is_empty())
        .unwrap_or_default();
    if satz.is_empty() {
        return "Gedanke".to_string();
    }
    gekuerzt(satz)
}

/// Subject and topic of the lesson a thought was spoken in. Nothing if it is unknown by now: a
/// thought must get stored whatever else happened in the vault.
fn bezug_der_lektion(vault: &Vault, lektion: Id) -> Option<(Option<Id>, Vec<Id>)> {
    let objekt = objekte::find(vault, lektion).ok().flatten()?;
    if objekt.doc.get_str("typ") != Some("lektion") {
        return None;
    }
    let fach = fach_von(&objekt.doc);
    let thema = objekt
        .doc
        .get_str("thema")
        .and_then(|s| s.trim().parse().ok());
    let themen = Vec::from_iter(thema);
    let fach = pruefe_bezuege(vault, fach, &themen, &[]).ok()?;
    Some((fach, themen))
}

/// Stores a spoken thought as a note of its own, complete with one write. Nobody has to decide
/// anything while speaking: spoken in a lesson, the thought carries that lesson's subject and
/// topic, otherwise it is free; both can be changed like on any note ([`zuordnen`]). It always
/// is a further page of its topic, the note of a topic stays what was written there on purpose.
pub fn gedanke_sammeln(
    vault: &Vault,
    text: &str,
    lektion: Option<Id>,
    erstellt: &str,
) -> Result<NotizSeite> {
    let text = text.replace("\r\n", "\n");
    if text.trim().is_empty() {
        return Err(Error::InvalidObject("a thought without text".into()));
    }
    let titel = gedanke_titel(&text);
    let bezug = lektion.and_then(|l| bezug_der_lektion(vault, l));
    let _guard = notiz::sperre(vault)?;
    let id = Id::new();
    let mut doc = Document::new(id, "notiz", &titel);
    doc.set("gedanke", true);
    doc.set("erstellt", erstellt);
    if let Some(l) = lektion {
        doc.set("lektion", l.to_string());
    }
    if let Some((fach, themen)) = bezug {
        if let Some(f) = fach {
            doc.set("fach", f.to_string());
        }
        if !themen.is_empty() {
            let liste = themen.iter().map(|t| t.to_string().into()).collect();
            doc.set("themen", Value::Sequence(liste));
            doc.set("seite", true);
        }
    }
    doc.body = format!("{}\n", text.trim());
    let path = vault.path(GEDANKEN).join(file_name(&id, &titel));
    frontmatter::write(&path, &doc)?;
    Ok(seite_von(vault, &path, &doc, id))
}

/// Replaces `fach`, `themen` and `knoten`. Only these lines (and `seite`) change.
pub fn zuordnen(
    vault: &Vault,
    id: Id,
    fach: Option<Id>,
    themen: &[Id],
    knoten: &[Id],
) -> Result<NotizSeite> {
    let fach = pruefe_bezuege(vault, fach, themen, knoten)?;
    let _guard = notiz::sperre(vault)?;
    let (path, doc) = finde_notiz(vault, id)?;
    // A thought assigned later must not become the note of its topic by that.
    let seite = if ist_gedanke(&doc) {
        !themen.is_empty()
    } else {
        wird_seite(vault, Some(id), themen)?
    };
    let als_zeile = |l: &[Id]| {
        (!l.is_empty()).then(|| liste_yaml(&l.iter().map(Id::to_string).collect::<Vec<_>>()))
    };
    let aenderungen: [Aenderung; 4] = [
        (
            "fach",
            fach.map(|f| (f.to_string(), Value::String(f.to_string()))),
        ),
        ("themen", als_zeile(themen)),
        ("knoten", als_zeile(knoten)),
        (
            "seite",
            seite.then(|| ("true".to_string(), Value::Bool(true))),
        ),
    ];
    setze_zeilen(&path, &aenderungen, false, true)?;
    lesen(vault, id)
}

/// Moves `from` to a free name in `dir`: an older copy from another device must not be replaced.
fn verschiebe(from: &Path, dir: &Path) -> Result<PathBuf> {
    std::fs::create_dir_all(dir).map_err(io(dir))?;
    let name = from
        .file_name()
        .ok_or_else(|| Error::InvalidObject(format!("{} has no name", from.display())))?;
    let ziel = dir.join(name);
    if ziel.exists() {
        return Err(Error::InvalidObject(format!(
            "{} already exists",
            ziel.display()
        )));
    }
    atomic::rename(from, &ziel)?;
    Ok(ziel)
}

/// The folder `path` lies in, relative to `base`.
fn ablage_von(base: &Path, path: &Path) -> String {
    path.parent()
        .map(|d| ordner::unterpfad(base, d))
        .unwrap_or_default()
}

fn hat_fach(doc: &Document) -> bool {
    match doc.meta.get("fach") {
        None | Some(Value::Null) => false,
        Some(Value::String(s)) => !s.trim().is_empty(),
        Some(_) => true,
    }
}

/// Moves a note to another folder (relative to `notizen/`, empty for `notizen/` itself); its file
/// name stays. Nothing else depends on where a note lies, with one exception for convenience: a
/// note without a subject takes that of a folder that has one. A subject it has never changes,
/// the frontmatter decides. Into `notizen/gedanken` only thoughts go.
pub fn verschieben(vault: &Vault, id: Id, ablage: &str) -> Result<NotizVerschoben> {
    let _guard = notiz::sperre(vault)?;
    let (path, doc) = finde_notiz(vault, id)?;
    let dir = ordner::ziel(vault, ablage, ist_gedanke(&doc))?;
    let von = ablage_von(&vault.path("notizen"), &path);
    if path.parent() == Some(dir.as_path()) {
        return Ok(NotizVerschoben {
            id,
            pfad: relativ(vault, &path),
            von,
            fach: None,
        });
    }
    let neu = verschiebe(&path, &dir)?;
    let fach = if hat_fach(&doc) {
        None
    } else {
        fach_des_ordners(vault, ablage)
    };
    if let Some(f) = fach {
        let zeile = (f.to_string(), Value::String(f.to_string()));
        setze_zeilen(&neu, &[("fach", Some(zeile))], false, false)?;
    }
    Ok(NotizVerschoben {
        id,
        pfad: relativ(vault, &neu),
        von,
        fach,
    })
}

/// Takes [`verschieben`] back: the note returns to `von`, and a subject the move gave it goes
/// again, unless it was changed in between.
pub fn verschieben_zurueck(
    vault: &Vault,
    id: Id,
    von: &str,
    fach: Option<Id>,
) -> Result<NotizSeite> {
    let _guard = notiz::sperre(vault)?;
    let (path, doc) = finde_notiz(vault, id)?;
    let dir = ordner::ziel_zurueck(vault, von)?;
    let neu = if path.parent() == Some(dir.as_path()) {
        path
    } else {
        verschiebe(&path, &dir)?
    };
    if fach.is_some() && fach_von(&doc) == fach {
        setze_zeilen(&neu, &[("fach", None)], false, false)?;
    }
    lesen(vault, id)
}

/// Moves the note to `papierkorb/notizen/`, below the same folders as before, so it can find its
/// way back. Returns the new path relative to the vault.
pub fn loeschen(vault: &Vault, id: Id) -> Result<String> {
    let _guard = notiz::sperre(vault)?;
    let (path, _) = finde_notiz(vault, id)?;
    let ablage = ablage_von(&vault.path("notizen"), &path);
    let ziel = verschiebe(&path, &vault.path(PAPIERKORB).join(ablage))?;
    Ok(relativ(vault, &ziel))
}

/// Takes a deleted note back into its folder, or into `notizen/` if that is gone. A topic that
/// got a new note in the meantime has two then; the older one counts, and the app points out the
/// other.
pub fn wiederherstellen(vault: &Vault, id: Id) -> Result<NotizSeite> {
    let _guard = notiz::sperre(vault)?;
    let (path, _) = finde(&vault.path(PAPIERKORB), id)?.ok_or_else(|| nicht_gefunden(id))?;
    let notizen = vault.path("notizen");
    let ablage = notizen.join(ablage_von(&vault.path(PAPIERKORB), &path));
    let dir = if ablage.is_dir() { ablage } else { notizen };
    verschiebe(&path, &dir)?;
    lesen(vault, id)
}

/// Everything a link in a note can point to, by title.
pub fn verweis_ziele(vault: &Vault) -> Result<Vec<VerweisZiel>> {
    let verborgen = crate::steuerung::zurueckgehaltene_lektionen(vault)?;
    let mut ziele: Vec<VerweisZiel> = objekte::alle(vault)?
        .into_iter()
        .filter_map(|o| {
            let id = o.id()?;
            let art = o.doc.get_str("typ")?;
            if !["notiz", "lektion", "knoten", "thema"].contains(&art) || ist_auftrag(&o.doc) {
                return None;
            }
            if art == "lektion" && verborgen.contains(&id) {
                return None;
            }
            Some(VerweisZiel {
                id,
                link: objekte::name_mit_id(&o.path)
                    .filter(|(von_datei, _)| *von_datei == id)
                    .map_or_else(|| id.to_string(), |(_, name)| name),
                art: art.to_string(),
                titel: o.titel().to_string(),
                aussage: o.doc.get_str("aussage").map(str::to_string),
                fach: fach_von(&o.doc),
                thema: o.doc.get_str("thema").and_then(|s| s.trim().parse().ok()),
            })
        })
        .collect();
    ziele.sort_by(|a, b| {
        a.titel
            .to_lowercase()
            .cmp(&b.titel.to_lowercase())
            .then(a.id.cmp(&b.id))
    });
    Ok(ziele)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notiz::{notiz_lesen, notiz_schreiben, stand_ohne_notiz, NotizGeschrieben};
    use std::fs;

    struct Welt {
        _dir: tempfile::TempDir,
        v: Vault,
        fach: Id,
        t1: Id,
        t2: Id,
        knoten: Id,
    }

    fn welt() -> Welt {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Mechanik", None)
            .unwrap()
            .id()
            .unwrap();
        let t1 = objekte::create(&v, Typ::Thema, "Federn", Some(fach))
            .unwrap()
            .id()
            .unwrap();
        let t2 = objekte::create(&v, Typ::Thema, "Pendel", Some(fach))
            .unwrap()
            .id()
            .unwrap();
        let knoten = objekte::create(&v, Typ::Knoten, "Hooke", None)
            .unwrap()
            .id()
            .unwrap();
        Welt {
            _dir: dir,
            v,
            fach,
            t1,
            t2,
            knoten,
        }
    }

    /// Writes the note at the topic from the state just read, as the app does.
    fn am_thema(w: &Welt, thema: Id, text: &str) -> notiz::ThemaNotiz {
        let stand = notiz_lesen(&w.v, thema)
            .unwrap()
            .map_or_else(stand_ohne_notiz, |n| n.stand);
        match notiz_schreiben(&w.v, thema, text, &stand).unwrap() {
            NotizGeschrieben::Ok(Some(n)) => n,
            andere => panic!("expected a write: {andere:?}"),
        }
    }

    fn roh(w: &Welt, n: &NotizSeite) -> String {
        fs::read_to_string(w.v.root().join(&n.pfad)).unwrap()
    }

    #[test]
    fn a_thought_is_a_note_in_its_fixed_place_with_a_title_from_its_words() {
        let w = welt();
        let n = gedanke_sammeln(
            &w.v,
            "  Warum ist die Feder linear? Das frage ich mich.  ",
            None,
            "2026-11-01T10:00:00+01:00",
        )
        .unwrap();
        assert_eq!(n.titel, "Warum ist die Feder linear");
        assert_eq!(n.text, "Warum ist die Feder linear? Das frage ich mich.\n");
        assert!(n.pfad.starts_with("notizen/gedanken/"), "{}", n.pfad);
        assert_eq!(n.fach, None);
        assert!(n.themen.is_empty());

        let alle = liste(&w.v).unwrap();
        assert_eq!(alle.kaputt, []);
        let zeile = &alle.notizen[0];
        assert!(zeile.gedanke);
        assert_eq!(zeile.erstellt.as_deref(), Some("2026-11-01T10:00:00+01:00"));
        assert_eq!(lesen(&w.v, n.id).unwrap(), n);

        // A note like any other from here on.
        assert!(matches!(
            speichern(&w.v, n.id, "anders", &n.stand).unwrap(),
            NotizGespeichert::Ok { .. }
        ));
        assert_eq!(lesen(&w.v, n.id).unwrap().text, "anders");
        let geloescht = loeschen(&w.v, n.id).unwrap();
        assert!(geloescht.starts_with("papierkorb/notizen/"));
    }

    #[test]
    fn the_title_comes_from_the_first_heading_else_the_first_line() {
        assert_eq!(titel_aus_text("# Feder\n\nText"), Some("Feder".into()));
        assert_eq!(
            titel_aus_text("Vorwort\n## Kapitel ##\n"),
            Some("Kapitel".into())
        );
        assert_eq!(
            titel_aus_text("\n\n- Erste Zeile\nZweite"),
            Some("Erste Zeile".into())
        );
        // A heading in a code block and a `#tag` are no headings.
        assert_eq!(
            titel_aus_text("```\n# kein\n```\n#tag stimmt"),
            Some("#tag stimmt".into())
        );
        assert_eq!(titel_aus_text("  \n\n"), None);
        let lang = titel_aus_text(&format!("# {}", "wort ".repeat(40))).unwrap();
        assert!(lang.ends_with("wort…"), "{lang}");
    }

    #[test]
    fn saving_a_page_names_it_by_its_text_and_keeps_a_title_he_gave() {
        let w = welt();
        // A new page has the placeholder; the heading names it, and follows the heading after.
        let n = anlegen_in(&w.v, OHNE_TITEL, "", None, &[], &[]).unwrap();
        speichern(&w.v, n.id, "# Federpendel\n\nText", &n.stand).unwrap();
        let n = lesen(&w.v, n.id).unwrap();
        assert_eq!(n.titel, "Federpendel");
        speichern(&w.v, n.id, "# Federschwingung\n\nText", &n.stand).unwrap();
        let n = lesen(&w.v, n.id).unwrap();
        assert_eq!(n.titel, "Federschwingung");
        // An empty text leaves the title alone.
        speichern(&w.v, n.id, "", &n.stand).unwrap();
        assert_eq!(lesen(&w.v, n.id).unwrap().titel, "Federschwingung");
        // A title he gave by hand does not follow the text.
        let m = anlegen_in(&w.v, "Mein Titel", "", None, &[], &[]).unwrap();
        speichern(&w.v, m.id, "# Etwas ganz anderes", &m.stand).unwrap();
        assert_eq!(lesen(&w.v, m.id).unwrap().titel, "Mein Titel");
    }

    #[test]
    fn a_plain_note_is_no_thought() {
        let w = welt();
        anlegen(&w.v, "Seite", None, &[], &[]).unwrap();
        let alle = liste(&w.v).unwrap();
        assert!(!alle.notizen[0].gedanke);
        assert_eq!(alle.notizen[0].erstellt, None);
    }

    #[test]
    fn a_thought_needs_words() {
        let w = welt();
        assert!(gedanke_sammeln(&w.v, " \n ", None, "x").is_err());
        assert!(liste(&w.v).unwrap().notizen.is_empty());
    }

    #[test]
    fn long_or_strange_speech_still_gets_a_clean_title() {
        assert_eq!(gedanke_titel("Kurz."), "Kurz");
        assert_eq!(gedanke_titel(" \n ... "), "Gedanke");
        assert_eq!(gedanke_titel("Zeile eins\nZeile zwei"), "Zeile eins");
        let titel = gedanke_titel(&"wort ".repeat(40));
        assert!(titel.ends_with("wort…"), "{titel}");
        assert!(titel.chars().count() <= GEDANKE_TITEL_MAX + 1);
        let ohne_luecke = gedanke_titel(&"ä".repeat(100));
        assert_eq!(ohne_luecke.chars().count(), GEDANKE_TITEL_MAX + 1);
    }

    fn lektion_in(w: &Welt, thema: Option<Id>) -> Id {
        let id = Id::new();
        let mut doc = Document::new(id, "lektion", "Schwingung");
        doc.set("fach", w.fach.to_string());
        if let Some(t) = thema {
            doc.set("thema", t.to_string());
        }
        let pfad =
            w.v.path("faecher/m/lektionen")
                .join(file_name(&id, "Schwingung"));
        frontmatter::write(&pfad, &doc).unwrap();
        id
    }

    #[test]
    fn a_thought_spoken_in_a_lesson_knows_where_it_came_from() {
        let w = welt();
        let lektion = lektion_in(&w, Some(w.t1));
        let n = gedanke_sammeln(&w.v, "Hm.", Some(lektion), "x").unwrap();
        assert_eq!(n.fach, Some(w.fach));
        assert_eq!(n.themen, [w.t1]);
        let doc = frontmatter::read(&w.v.root().join(&n.pfad)).unwrap();
        assert_eq!(doc.get_str("lektion"), Some(lektion.to_string().as_str()));

        // It stands at the topic, but the topic's own note stays free.
        assert_eq!(notiz_lesen(&w.v, w.t1).unwrap(), None);
    }

    #[test]
    fn an_unknown_lesson_never_costs_the_thought() {
        let w = welt();
        let n = gedanke_sammeln(&w.v, "Trotzdem.", Some(Id::new()), "x").unwrap();
        assert_eq!(n.fach, None);
        assert!(n.themen.is_empty());
        let thema_weg = lektion_in(&w, Some(Id::new()));
        let n = gedanke_sammeln(&w.v, "Auch das.", Some(thema_weg), "x").unwrap();
        assert!(n.themen.is_empty());
    }

    #[test]
    fn a_thought_assigned_later_never_becomes_the_note_of_the_topic() {
        let w = welt();
        let n = gedanke_sammeln(&w.v, "Später zuordnen.", None, "x").unwrap();
        let z = zuordnen(&w.v, n.id, Some(w.fach), &[w.t2], &[]).unwrap();
        assert_eq!(z.themen, [w.t2]);
        assert_eq!(notiz_lesen(&w.v, w.t2).unwrap(), None);
        let doc = frontmatter::read(&w.v.root().join(&z.pfad)).unwrap();
        assert_eq!(doc.meta.get("seite").and_then(Value::as_bool), Some(true));

        let frei = zuordnen(&w.v, n.id, None, &[], &[]).unwrap();
        let doc = frontmatter::read(&w.v.root().join(&frei.pfad)).unwrap();
        assert_eq!(doc.meta.get("seite"), None);
        assert!(ist_gedanke(&doc));
    }

    #[test]
    fn a_new_note_is_complete_after_one_write_and_keeps_its_id() {
        let w = welt();
        let n = anlegen(&w.v, " Bloch ", Some(w.fach), &[], &[w.knoten]).unwrap();
        assert_eq!(n.titel, "Bloch");
        assert!(n.pfad.starts_with(&format!("notizen/{}-bloch", n.id)));
        let doc = frontmatter::read(&w.v.root().join(&n.pfad)).unwrap();
        assert_eq!(doc.get_str("typ"), Some("notiz"));
        assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
        assert_eq!(doc.id(), Some(n.id));
        assert_eq!(fach_von(&doc), Some(w.fach));
        assert_eq!(ids(&doc, "knoten"), [w.knoten]);

        assert!(anlegen(&w.v, "  ", None, &[], &[]).is_err());
        assert!(anlegen(&w.v, "x", Some(w.t1), &[], &[]).is_err(), "no fach");
        assert!(
            anlegen(&w.v, "x", None, &[w.fach], &[]).is_err(),
            "no topic"
        );
        assert!(
            anlegen(&w.v, "x", None, &[], &[w.t1]).is_err(),
            "no knowledge node"
        );
    }

    #[test]
    fn a_note_about_one_topic_takes_the_subject_and_is_the_topic_note() {
        let w = welt();
        let n = anlegen(&w.v, "Federn", None, &[w.t1], &[]).unwrap();
        assert_eq!(n.fach, Some(w.fach));
        assert_eq!(notiz_lesen(&w.v, w.t1).unwrap().unwrap().id, n.id);

        // The topic note and the page are one file.
        am_thema(&w, w.t1, "am Thema");
        assert_eq!(lesen(&w.v, n.id).unwrap().text, "am Thema");
        let s = lesen(&w.v, n.id).unwrap();
        speichern(&w.v, n.id, "als Seite", &s.stand).unwrap();
        assert_eq!(notiz_lesen(&w.v, w.t1).unwrap().unwrap().text, "als Seite");
    }

    #[test]
    fn a_further_note_about_a_topic_is_a_page_and_does_not_replace_its_note() {
        let w = welt();
        let eins = anlegen(&w.v, "Federn", None, &[w.t1], &[]).unwrap();
        let zwei = anlegen(&w.v, "Noch eine", None, &[w.t1], &[]).unwrap();
        assert!(roh(&w, &zwei).contains("seite: true"));
        assert!(!roh(&w, &eins).contains("seite:"));
        let n = notiz_lesen(&w.v, w.t1).unwrap().unwrap();
        assert_eq!(n.id, eins.id);
        assert_eq!(n.weitere, 0, "a page is no second note of the topic");

        // The mark goes with the assignment.
        let frei = zuordnen(&w.v, zwei.id, None, &[], &[]).unwrap();
        assert!(frei.themen.is_empty());
        assert!(!roh(&w, &frei).contains("seite:"));
        let wieder = zuordnen(&w.v, zwei.id, None, &[w.t1], &[]).unwrap();
        assert!(roh(&w, &wieder).contains("seite: true"));
        // Moved to a topic without a note, it becomes that topic's note.
        let anders = zuordnen(&w.v, zwei.id, None, &[w.t2], &[]).unwrap();
        assert!(!roh(&w, &anders).contains("seite:"));
        assert_eq!(notiz_lesen(&w.v, w.t2).unwrap().unwrap().id, zwei.id);
    }

    #[test]
    fn saving_changes_only_the_body() {
        let w = welt();
        let n = anlegen(&w.v, "Handarbeit", None, &[], &[]).unwrap();
        let datei = w.v.root().join(&n.pfad);
        // Comments, quoting and an unknown field must survive every save.
        let kopf = format!(
            "---\n# von Hand\nid: {}\ntyp: notiz\nschema: 1\ntitel: 'Handarbeit'\nobsidian_tag: x\n---\n",
            n.id
        );
        fs::write(&datei, format!("{kopf}alt\n")).unwrap();
        let s = lesen(&w.v, n.id).unwrap();
        let text = "# Seite\r\n\r\n$$E = mc^2$$\r\n---\r\nEnde";
        let g = speichern(&w.v, n.id, text, &s.stand).unwrap();
        assert!(matches!(g, NotizGespeichert::Ok { .. }));
        let lf = text.replace("\r\n", "\n");
        assert_eq!(fs::read_to_string(&datei).unwrap(), format!("{kopf}{lf}"));
        assert_eq!(lesen(&w.v, n.id).unwrap().text, lf);
    }

    #[test]
    fn a_bom_and_crlf_in_the_frontmatter_stay() {
        let w = welt();
        let n = anlegen(&w.v, "Windows", None, &[], &[]).unwrap();
        let datei = w.v.root().join(&n.pfad);
        let kopf = format!(
            "\u{feff}---\r\nid: {}\r\ntyp: notiz\r\nschema: 1\r\ntitel: Windows\r\n---\r\n",
            n.id
        );
        fs::write(&datei, format!("{kopf}alt\r\nzwei\r\n")).unwrap();
        let s = lesen(&w.v, n.id).unwrap();
        assert_eq!(s.text, "alt\nzwei\n");
        // Unchanged text under another line ending: not a change from outside.
        let g = speichern(&w.v, n.id, "neu\n", &s.stand).unwrap();
        assert!(matches!(g, NotizGespeichert::Ok { .. }));
        assert_eq!(fs::read_to_string(&datei).unwrap(), format!("{kopf}neu\n"));
    }

    #[test]
    fn a_text_changed_from_outside_is_not_overwritten() {
        let w = welt();
        let n = anlegen(&w.v, "Geteilt", None, &[], &[]).unwrap();
        let s = lesen(&w.v, n.id).unwrap();
        let stand = match speichern(&w.v, n.id, "meins", &s.stand).unwrap() {
            NotizGespeichert::Ok { stand, .. } => stand,
            andere => panic!("{andere:?}"),
        };
        let datei = w.v.root().join(&n.pfad);
        let aussen = fs::read_to_string(&datei)
            .unwrap()
            .replace("meins", "von Obsidian");
        fs::write(&datei, &aussen).unwrap();

        let (text, neu) = match speichern(&w.v, n.id, "meins, weiter", &stand).unwrap() {
            NotizGespeichert::Geaendert { text, stand } => (text, stand),
            andere => panic!("{andere:?}"),
        };
        assert_eq!(text, "von Obsidian");
        assert_eq!(fs::read_to_string(&datei).unwrap(), aussen);

        // The same text is no conflict, and with the new state the writer may decide.
        assert!(matches!(
            speichern(&w.v, n.id, "von Obsidian", &stand).unwrap(),
            NotizGespeichert::Ok { .. }
        ));
        speichern(&w.v, n.id, "doch meins", &neu).unwrap();
        assert_eq!(lesen(&w.v, n.id).unwrap().text, "doch meins");
    }

    #[test]
    fn a_title_or_assignment_in_between_does_not_stop_saving() {
        let w = welt();
        let n = anlegen(&w.v, "Alt", None, &[], &[]).unwrap();
        titel_setzen(&w.v, n.id, "Neu: mit Doppelpunkt").unwrap();
        zuordnen(&w.v, n.id, Some(w.fach), &[w.t2], &[]).unwrap();
        let g = speichern(&w.v, n.id, "Text", &n.stand).unwrap();
        assert!(matches!(g, NotizGespeichert::Ok { .. }));
        let s = lesen(&w.v, n.id).unwrap();
        assert_eq!(s.titel, "Neu: mit Doppelpunkt");
        assert_eq!(s.pfad, n.pfad, "the file name stays");
        assert_eq!(s.fach, Some(w.fach));
        assert_eq!(s.themen, [w.t2]);
        assert!(titel_setzen(&w.v, n.id, " ").is_err());
        assert!(titel_setzen(&w.v, n.id, "zwei\nZeilen").is_err());
    }

    #[test]
    fn links_are_read_outside_code_only() {
        let (a, b, c, d) = (Id::new(), Id::new(), Id::new(), Id::new());
        let text = format!(
            "Siehe [[{a}|A]] und [[{b}]], nochmal [[{a}]].\n`[[{c}]]`\n```\n[[{c}|Code]]\n```\n[[kein-id|x]] [[{d}|D\n"
        );
        assert_eq!(verweise(&text), [a, b]);
        let klein = format!("[[{}|x]]", a.to_string().to_lowercase());
        assert_eq!(verweise(&klein), [a]);
    }

    #[test]
    fn backlinks_find_direct_and_slug_links_and_ignore_code() {
        let (ziel, andere, n1, n2, n3, n4) = (
            Id::new(),
            Id::new(),
            Id::new(),
            Id::new(),
            Id::new(),
            Id::new(),
        );
        let zeile = |id, text: &str| NotizZeile {
            id,
            titel: format!("Notiz {id}"),
            pfad: format!("notizen/{id}.md"),
            fach: None,
            themen: vec![],
            knoten: vec![],
            text: text.to_string(),
            geaendert: None,
            gedanke: false,
            erstellt: None,
        };
        let notizen = vec![
            // Direct link
            zeile(n1, &format!("Hier steht [[{ziel}|Ziel]]")),
            // Link with slug and path
            zeile(
                n2,
                &format!("Hier steht [[{ziel}-mein-slug|Ziel]] und [[notizen/{ziel}-slug]]"),
            ),
            // Code block and inline code: should NOT be counted (Gegenprobe)
            zeile(n3, &format!("```\n[[{ziel}]]\n```\n`[[{ziel}]]`")),
            // Link to another note: should NOT be counted
            zeile(n4, &format!("Link zu [[{andere}]]")),
            // Link to self: should NOT be counted
            zeile(ziel, &format!("Selbstlink [[{ziel}]]")),
        ];
        let funde = rueckverweise(&notizen, ziel);
        let gefundene_ids: Vec<Id> = funde.iter().map(|n| n.id).collect();
        assert_eq!(gefundene_ids, vec![n1, n2]);
    }

    #[test]
    fn linked_nodes_land_in_the_frontmatter_once_and_stay() {
        let w = welt();
        let n = anlegen(&w.v, "Mit Link", None, &[], &[]).unwrap();
        let andere = anlegen(&w.v, "Ziel", None, &[], &[]).unwrap();
        let text = format!("[[{}|Hooke]] und [[{}|Ziel]]", w.knoten, andere.id);
        match speichern(&w.v, n.id, &text, &n.stand).unwrap() {
            NotizGespeichert::Ok { knoten, .. } => assert_eq!(knoten, [w.knoten]),
            andere => panic!("{andere:?}"),
        }
        assert_eq!(lesen(&w.v, n.id).unwrap().knoten, [w.knoten]);

        let s = lesen(&w.v, n.id).unwrap();
        speichern(&w.v, n.id, &format!("{text} und nochmal"), &s.stand).unwrap();
        speichern(&w.v, n.id, "ohne Link", &lesen(&w.v, n.id).unwrap().stand).unwrap();
        assert_eq!(lesen(&w.v, n.id).unwrap().knoten, [w.knoten]);
        assert_eq!(roh(&w, &s).matches("knoten:").count(), 1);

        // The note at the topic takes the same way.
        let text = format!("[[{}|Hooke]]", w.knoten);
        am_thema(&w, w.t1, &text);
        let am_thema = notiz_lesen(&w.v, w.t1).unwrap().unwrap();
        assert_eq!(lesen(&w.v, am_thema.id).unwrap().knoten, [w.knoten]);
    }

    #[test]
    fn lesen_uses_lru_cache_and_invalidates_on_speichern_and_move() {
        let w = welt();
        let n = anlegen(&w.v, "Cache-Notiz", None, &[], &[]).unwrap();
        let pfad = w.v.root().join(&n.pfad);

        let erst = lesen(&w.v, n.id).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&pfad));
        assert_eq!(erst.text, "");

        let neu = speichern(&w.v, n.id, "Erster Inhalt", &erst.stand).unwrap();
        let stand = match neu {
            NotizGespeichert::Ok { stand, .. } => stand,
            andere => panic!("{andere:?}"),
        };
        assert!(!crate::datei_cache::global_enthaelt(&pfad));
        assert_eq!(lesen(&w.v, n.id).unwrap().text, "Erster Inhalt");
        assert!(crate::datei_cache::global_enthaelt(&pfad));

        crate::ordner::anlegen(&w.v, "Unter", None).unwrap();
        let verschoben = verschieben(&w.v, n.id, "Unter").unwrap();
        assert!(!crate::datei_cache::global_enthaelt(&pfad));
        let danach = lesen(&w.v, n.id).unwrap();
        assert_eq!(danach.pfad, verschoben.pfad);
        assert_eq!(danach.text, "Erster Inhalt");
        assert_eq!(danach.stand, stand);
    }

    #[test]
    fn the_list_shows_notes_and_names_what_it_cannot_show() {
        let w = welt();
        let a = anlegen(&w.v, "A", None, &[w.t1], &[]).unwrap();
        fs::write(w.v.path("notizen").join("ohne-kopf.md"), "# Nur Text\n").unwrap();
        fs::write(
            w.v.path("notizen").join("konflikt.md"),
            "---\nid: x\n<<<<<<< HEAD\ntitel: A\n=======\ntitel: B\n>>>>>>> y\n---\n",
        )
        .unwrap();
        let l = liste(&w.v).unwrap();
        assert_eq!(l.notizen.len(), 1);
        assert_eq!(l.notizen[0].id, a.id);
        assert_eq!(l.notizen[0].fach, Some(w.fach));
        assert_eq!(l.notizen[0].themen, [w.t1]);
        assert!(l.notizen[0].geaendert.is_some());
        let pfade: Vec<_> = l.kaputt.iter().map(|k| k.pfad.as_str()).collect();
        assert_eq!(pfade, ["notizen/konflikt.md", "notizen/ohne-kopf.md"]);
        assert!(l.kaputt[0].grund.contains("Konfliktmarken"));
    }

    #[test]
    fn deleting_keeps_the_text_and_undo_brings_it_back() {
        let w = welt();
        let n = anlegen(&w.v, "Weg", None, &[w.t1], &[]).unwrap();
        speichern(&w.v, n.id, "Inhalt", &n.stand).unwrap();

        let pfad = loeschen(&w.v, n.id).unwrap();
        assert!(pfad.starts_with("papierkorb/notizen/"), "{pfad}");
        assert_eq!(
            frontmatter::read(&w.v.root().join(&pfad)).unwrap().body,
            "Inhalt"
        );
        assert!(!w.v.root().join(&n.pfad).exists());

        // Gone for everyone who reads objects, in the list only in the bin.
        assert!(lesen(&w.v, n.id).is_err());
        assert!(speichern(&w.v, n.id, "x", "y").is_err());
        assert!(loeschen(&w.v, n.id).is_err());
        assert_eq!(notiz_lesen(&w.v, w.t1).unwrap(), None);
        assert!(objekte::find(&w.v, n.id).unwrap().is_none());
        assert!(objekte::list(&w.v, Typ::Notiz).unwrap().0.is_empty());
        let l = liste(&w.v).unwrap();
        assert!(l.notizen.is_empty());
        assert_eq!(l.papierkorb.len(), 1);

        let zurueck = wiederherstellen(&w.v, n.id).unwrap();
        assert_eq!(zurueck.pfad, n.pfad);
        assert_eq!(zurueck.text, "Inhalt");
        assert_eq!(notiz_lesen(&w.v, w.t1).unwrap().unwrap().id, n.id);
        assert!(liste(&w.v).unwrap().papierkorb.is_empty());
        assert!(wiederherstellen(&w.v, n.id).is_err());
    }

    #[test]
    fn a_file_at_the_target_is_never_replaced() {
        let w = welt();
        let n = anlegen(&w.v, "Doppelt", None, &[], &[]).unwrap();
        let pfad = loeschen(&w.v, n.id).unwrap();
        // The same file came back through a sync while it lay in the bin.
        fs::write(w.v.root().join(&n.pfad), "---\nanders: ja\n---\n").unwrap();
        assert!(wiederherstellen(&w.v, n.id).is_err());
        assert!(w.v.root().join(&pfad).is_file());
        assert_eq!(
            fs::read_to_string(w.v.root().join(&n.pfad)).unwrap(),
            "---\nanders: ja\n---\n"
        );
    }

    #[test]
    fn a_note_with_any_file_name_is_found_by_its_id() {
        let w = welt();
        let id = Id::new();
        fs::create_dir(w.v.path("notizen").join("eigen")).unwrap();
        fs::write(
            w.v.path("notizen").join("eigen/name.md"),
            format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Frei\n---\nText\n"),
        )
        .unwrap();
        let n = lesen(&w.v, id).unwrap();
        assert_eq!(n.pfad, "notizen/eigen/name.md");
        assert_eq!(n.text, "Text\n");
    }

    #[test]
    fn link_targets_cover_notes_lessons_nodes_and_topics() {
        let w = welt();
        let notiz = anlegen(&w.v, "Eine Notiz", None, &[], &[]).unwrap();
        let lektion = objekte::create(&w.v, Typ::Lektion, "Die Lektion", Some(w.fach)).unwrap();
        let mut doc = lektion.doc.clone();
        doc.set("thema", w.t1.to_string());
        frontmatter::write(&lektion.path, &doc).unwrap();
        let knoten = objekte::find(&w.v, w.knoten).unwrap().unwrap();
        let mut doc = knoten.doc.clone();
        doc.set("aussage", "F = -kx");
        frontmatter::write(&knoten.path, &doc).unwrap();
        objekte::create(&w.v, Typ::Pruefung, "Keine", Some(w.fach)).unwrap();
        // A deleted note is no target.
        let weg = anlegen(&w.v, "Geloescht", None, &[], &[]).unwrap();
        loeschen(&w.v, weg.id).unwrap();

        let ziele = verweis_ziele(&w.v).unwrap();
        let titel: Vec<_> = ziele.iter().map(|z| z.titel.as_str()).collect();
        assert_eq!(
            titel,
            ["Die Lektion", "Eine Notiz", "Federn", "Hooke", "Pendel"]
        );
        let l = &ziele[0];
        assert_eq!((l.art.as_str(), l.thema), ("lektion", Some(w.t1)));
        assert_eq!(l.fach, Some(w.fach));
        assert_eq!(ziele[1].id, notiz.id);
        assert_eq!(ziele[3].aussage.as_deref(), Some("F = -kx"));
    }

    #[test]
    fn a_folder_description_is_no_note_and_never_unreadable() {
        let w = welt();
        ordner::anlegen(&w.v, "M", Some(w.fach)).unwrap();
        let l = liste(&w.v).unwrap();
        assert_eq!((l.notizen.len(), l.kaputt.len()), (0, 0));
        assert_eq!(l.ordner.len(), 1);

        // Broken by a sync or written by hand: still none of the list's business.
        for roh in [
            "# Nur Text\n",
            "---\nid: x\n<<<<<<< HEAD\ntitel: A\n=======\n",
        ] {
            fs::write(w.v.path("notizen/M/ordner.md"), roh).unwrap();
            let l = liste(&w.v).unwrap();
            assert_eq!((l.notizen.len(), l.kaputt.len()), (0, 0), "{roh}");
        }

        // A note that happens to be called that stays a note.
        let id = Id::new();
        fs::write(
            w.v.path("notizen/M/ordner.md"),
            format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Ordner\n---\nText\n"),
        )
        .unwrap();
        assert_eq!(liste(&w.v).unwrap().notizen[0].id, id);
        assert_eq!(lesen(&w.v, id).unwrap().text, "Text\n");
    }

    #[test]
    fn moving_keeps_the_name_and_everything_in_the_file() {
        let w = welt();
        ordner::anlegen(&w.v, "A", None).unwrap();
        ordner::anlegen(&w.v, "A/B", None).unwrap();
        let n = anlegen(&w.v, "Reise", None, &[w.t1], &[w.knoten]).unwrap();
        speichern(&w.v, n.id, "Text", &n.stand).unwrap();
        let name = n.pfad.rsplit('/').next().unwrap().to_string();
        let vorher = roh(&w, &n);

        let m = verschieben(&w.v, n.id, "A/B").unwrap();
        assert_eq!(m.pfad, format!("notizen/A/B/{name}"));
        assert_eq!((m.von.as_str(), m.fach), ("", None));
        assert_eq!(
            fs::read_to_string(w.v.root().join(&m.pfad)).unwrap(),
            vorher
        );
        assert_eq!(notiz_lesen(&w.v, w.t1).unwrap().unwrap().id, n.id);

        let zurueck = verschieben(&w.v, n.id, "A").unwrap();
        assert_eq!(zurueck.von, "A/B");
        // Already there: nothing to do, and nothing to take back.
        let bleibt = verschieben(&w.v, n.id, "A").unwrap();
        assert_eq!(
            (bleibt.pfad.as_str(), bleibt.von.as_str()),
            (zurueck.pfad.as_str(), "A")
        );
        assert_eq!(verschieben(&w.v, n.id, "").unwrap().pfad, n.pfad);

        assert!(verschieben(&w.v, n.id, "Fehlt").is_err());
        assert!(verschieben(&w.v, n.id, "../knoten").is_err());
        fs::create_dir_all(w.v.path("notizen/A/B/C")).unwrap();
        let e = verschieben(&w.v, n.id, "A/B/C").unwrap_err();
        assert!(e.to_string().contains("folder depth"), "{e}");
        assert!(verschieben(&w.v, Id::new(), "A").is_err());
    }

    #[test]
    fn a_folder_of_a_subject_gives_it_to_a_note_without_one_and_undo_takes_it_back() {
        let w = welt();
        ordner::anlegen(&w.v, "Mechanik", Some(w.fach)).unwrap();
        let n = anlegen(&w.v, "Frei", None, &[], &[]).unwrap();
        let vorher = roh(&w, &n);

        let m = verschieben(&w.v, n.id, "Mechanik").unwrap();
        assert_eq!(m.fach, Some(w.fach));
        assert_eq!(lesen(&w.v, n.id).unwrap().fach, Some(w.fach));

        let z = verschieben_zurueck(&w.v, n.id, &m.von, m.fach).unwrap();
        assert_eq!((z.fach, z.pfad.as_str()), (None, n.pfad.as_str()));
        assert_eq!(roh(&w, &n), vorher, "undo leaves no trace");

        // The subject changed in between: undo keeps that decision.
        let anderes = objekte::create(&w.v, Typ::Fach, "Optik", None).unwrap();
        let anderes = anderes.id().unwrap();
        let m = verschieben(&w.v, n.id, "Mechanik").unwrap();
        zuordnen(&w.v, n.id, Some(anderes), &[], &[]).unwrap();
        let z = verschieben_zurueck(&w.v, n.id, &m.von, m.fach).unwrap();
        assert_eq!(z.fach, Some(anderes));
    }

    #[test]
    fn a_subject_a_note_has_never_changes() {
        let w = welt();
        let optik = objekte::create(&w.v, Typ::Fach, "Optik", None).unwrap();
        ordner::anlegen(&w.v, "Optik", optik.id()).unwrap();
        let n = anlegen(&w.v, "Mechanik", Some(w.fach), &[], &[]).unwrap();
        let m = verschieben(&w.v, n.id, "Optik").unwrap();
        assert_eq!(m.fach, None);
        assert_eq!(lesen(&w.v, n.id).unwrap().fach, Some(w.fach));

        // Not even one that is no valid ID: it is not empty, someone wrote it.
        let hand = anlegen(&w.v, "Hand", None, &[], &[]).unwrap();
        let datei = w.v.root().join(&hand.pfad);
        let text = fs::read_to_string(&datei).unwrap();
        fs::write(&datei, text.replacen("titel:", "fach: e4\ntitel:", 1)).unwrap();
        assert_eq!(verschieben(&w.v, hand.id, "Optik").unwrap().fach, None);
    }

    #[test]
    fn a_new_note_takes_the_subject_of_its_folder_unless_it_has_one() {
        let w = welt();
        let optik = objekte::create(&w.v, Typ::Fach, "Optik", None).unwrap();
        let optik = optik.id().unwrap();
        ordner::anlegen(&w.v, "M", Some(w.fach)).unwrap();
        ordner::anlegen(&w.v, "M/Tief", None).unwrap();
        ordner::anlegen(&w.v, "Frei", None).unwrap();

        let n = anlegen_in(&w.v, "A", "M/Tief", None, &[], &[]).unwrap();
        assert!(n.pfad.starts_with("notizen/M/Tief/"), "{}", n.pfad);
        assert_eq!(n.fach, Some(w.fach));
        let b = anlegen_in(&w.v, "B", "M", Some(optik), &[], &[]).unwrap();
        assert_eq!(b.fach, Some(optik));
        let c = anlegen_in(&w.v, "C", "Frei", None, &[], &[]).unwrap();
        assert_eq!(c.fach, None);
        assert!(anlegen_in(&w.v, "D", "Fehlt", None, &[], &[]).is_err());
        assert!(anlegen_in(&w.v, "E", "gedanken", None, &[], &[]).is_err());

        // A subject that is gone is no reason to refuse a note.
        let datei = w.v.path("notizen/Frei/ordner.md");
        let text = fs::read_to_string(&datei).unwrap();
        let zeile = format!("fach: {}\ntitel:", Id::new());
        fs::write(&datei, text.replacen("titel:", &zeile, 1)).unwrap();
        let f = anlegen_in(&w.v, "F", "Frei", None, &[], &[]).unwrap();
        assert_eq!(f.fach, None);
    }

    #[test]
    fn the_bin_keeps_the_folder_and_the_note_finds_its_way_back() {
        let w = welt();
        ordner::anlegen(&w.v, "A", None).unwrap();
        ordner::anlegen(&w.v, "A/B", None).unwrap();
        let n = anlegen_in(&w.v, "Tief", "A/B", None, &[], &[]).unwrap();
        let weg = loeschen(&w.v, n.id).unwrap();
        assert!(weg.starts_with("papierkorb/notizen/A/B/"), "{weg}");
        assert_eq!(liste(&w.v).unwrap().papierkorb.len(), 1);
        assert_eq!(wiederherstellen(&w.v, n.id).unwrap().pfad, n.pfad);

        // The folder is gone: the note goes to the top rather than making it up again.
        loeschen(&w.v, n.id).unwrap();
        ordner::umbenennen(&w.v, "A/B", "C").unwrap();
        let z = wiederherstellen(&w.v, n.id).unwrap();
        assert_eq!(z.pfad.matches('/').count(), 1, "{}", z.pfad);
    }

    #[test]
    fn notes_deleted_before_folders_existed_still_come_back() {
        let w = welt();
        let n = anlegen(&w.v, "Flach", None, &[], &[]).unwrap();
        let weg = loeschen(&w.v, n.id).unwrap();
        assert_eq!(weg.matches('/').count(), 2, "{weg}");
        assert_eq!(wiederherstellen(&w.v, n.id).unwrap().pfad, n.pfad);
    }

    #[test]
    fn two_notes_with_one_id_are_reported() {
        let w = welt();
        let n = anlegen(&w.v, "Eine", None, &[], &[]).unwrap();
        ordner::anlegen(&w.v, "Kopie", None).unwrap();
        assert_eq!(liste(&w.v).unwrap().doppelte, []);
        let name = n.pfad.rsplit('/').next().unwrap();
        let kopie = w.v.path("notizen/Kopie").join(name);
        fs::copy(w.v.root().join(&n.pfad), &kopie).unwrap();
        let d = liste(&w.v).unwrap().doppelte;
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].id, n.id);
        assert_eq!(d[0].pfade[0], n.pfad);
        assert_eq!(objekte::doppelte_ids(&w.v).unwrap(), d);

        // In the bin a copy is no duplicate.
        fs::remove_file(kopie).unwrap();
        loeschen(&w.v, n.id).unwrap();
        assert_eq!(objekte::doppelte_ids(&w.v).unwrap(), []);
    }

    #[test]
    fn a_link_means_the_same_in_every_form() {
        #[derive(serde::Deserialize)]
        struct Fall {
            inhalt: String,
            ziel: Option<String>,
        }
        let faelle: Vec<Fall> =
            serde_json::from_str(include_str!("../../../docs/format/link-ziele.json")).unwrap();
        assert!(faelle.len() > 10);
        for f in faelle {
            let ziel = link_ziel(&f.inhalt).map(|i| i.to_string());
            assert_eq!(ziel, f.ziel, "{:?}", f.inhalt);
        }
    }

    #[test]
    fn links_with_a_slug_count_like_the_short_form() {
        let (a, b, c) = (Id::new(), Id::new(), Id::new());
        let text = format!(
            "[[{a}-bloch|A]] [[notizen/mechanik/{b}-kurz|B]] `[[{c}-code|C]]` [[{a}|nochmal]]\r\nweiter\r\n"
        );
        assert_eq!(verweise(&text), [a, b]);
    }

    #[test]
    fn saving_gives_links_their_file_name() {
        let w = welt();
        let ziel = anlegen(&w.v, "Größe von Ziel", None, &[], &[]).unwrap();
        let n = anlegen(&w.v, "Quelle", None, &[], &[]).unwrap();
        let name = ziel
            .pfad
            .rsplit('/')
            .next()
            .unwrap()
            .trim_end_matches(".md");
        let k = w.knoten;
        let fremd = Id::new();
        let text = format!(
            "[[{z}|Mein Text]] und [[{z}]] und [[{k}|Hooke]] und [[{fremd}|weg]]\n`[[{z}|Code]]`\n",
            z = ziel.id
        );
        let stand = match speichern(&w.v, n.id, &text, &n.stand).unwrap() {
            NotizGespeichert::Ok { stand, knoten } => {
                assert_eq!(knoten, [k], "a link in the long form counts as well");
                stand
            }
            andere => panic!("{andere:?}"),
        };
        let gelesen = lesen(&w.v, n.id).unwrap();
        let knoten_datei = objekte::find(&w.v, k).unwrap().unwrap().path;
        let k_name = knoten_datei.file_stem().unwrap().to_string_lossy();
        assert_eq!(
            gelesen.text,
            format!(
                "[[{name}|Mein Text]] und [[{name}|Größe von Ziel]] und [[{k_name}|Hooke]] und [[{fremd}|weg]]\n`[[{z}|Code]]`\n",
                z = ziel.id
            )
        );
        assert_eq!(gelesen.stand, stand, "the state fits the file");

        // What the editor still shows is no conflict, and the file stays the same.
        assert!(matches!(
            speichern(&w.v, n.id, &text, &stand).unwrap(),
            NotizGespeichert::Ok { .. }
        ));
        assert_eq!(lesen(&w.v, n.id).unwrap().text, gelesen.text);
        let spaet = speichern(&w.v, n.id, &text, "alter-stand").unwrap();
        assert!(matches!(spaet, NotizGespeichert::Ok { .. }), "{spaet:?}");
    }

    #[test]
    fn links_in_another_form_stay_as_they_are() {
        let w = welt();
        let ziel = anlegen(&w.v, "Ziel", None, &[], &[]).unwrap();
        let n = anlegen(&w.v, "Quelle", None, &[], &[]).unwrap();
        let text = format!(
            "[[{i}-alter-slug|A]] [[notizen/{i}|B]] [[Bloch-Theorem]]\n",
            i = ziel.id
        );
        speichern(&w.v, n.id, &text, &n.stand).unwrap();
        assert_eq!(lesen(&w.v, n.id).unwrap().text, text);
    }

    #[test]
    fn a_target_with_a_file_name_of_its_own_keeps_the_short_link() {
        let w = welt();
        let id = Id::new();
        fs::write(
            w.v.path("notizen").join("Bloch.md"),
            format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Frei\n---\n"),
        )
        .unwrap();
        let n = anlegen(&w.v, "Quelle", None, &[], &[]).unwrap();
        let text = format!("[[{id}|B]]\n");
        speichern(&w.v, n.id, &text, &n.stand).unwrap();
        assert_eq!(lesen(&w.v, n.id).unwrap().text, text);
        let z = verweis_ziele(&w.v).unwrap();
        assert_eq!(z.iter().find(|z| z.id == id).unwrap().link, id.to_string());
        let quelle = z.iter().find(|z| z.id == n.id).unwrap();
        assert_eq!(quelle.link, format!("{}-quelle", n.id));
    }

    #[test]
    fn imported_and_locked_files_are_not_rewritten() {
        let w = welt();
        let ziel = anlegen(&w.v, "Ziel", None, &[], &[]).unwrap();
        for zeile in [
            "herkunft: lernzentrale:e4/x",
            "unberuehrt: true",
            "unberuehrt: ja",
        ] {
            let n = anlegen(&w.v, "Import", None, &[], &[]).unwrap();
            let datei = w.v.root().join(&n.pfad);
            let t = fs::read_to_string(&datei).unwrap();
            fs::write(&datei, t.replacen("titel:", &format!("{zeile}\ntitel:"), 1)).unwrap();
            let text = format!("[[{}|Ziel]]\n", ziel.id);
            speichern(&w.v, n.id, &text, &n.stand).unwrap();
            assert_eq!(lesen(&w.v, n.id).unwrap().text, text, "{zeile}");
            let voll = format!("---\ntyp: notiz\n{zeile}\n---\n{text}");
            assert_eq!(datei_mit_slugs(&w.v, &voll).unwrap(), voll);
        }
    }

    #[test]
    fn the_note_at_a_topic_and_a_file_from_the_bridge_get_the_same_links() {
        let w = welt();
        let ziel = anlegen(&w.v, "Ziel", None, &[], &[]).unwrap();
        let name = format!("{}-ziel", ziel.id);
        let text = format!("[[{}|Z]]\n", ziel.id);
        let n = am_thema(&w, w.t1, &text);
        assert_eq!(n.text, format!("[[{name}|Z]]\n"));

        let kopf = "---\r\n# bleibt\r\ntyp: notiz\r\n---\r\n";
        let neu = datei_mit_slugs(&w.v, &format!("{kopf}{text}")).unwrap();
        assert_eq!(neu, format!("{kopf}[[{name}|Z]]\n"));
        let ohne = format!("{kopf}Kein Link\n");
        assert_eq!(datei_mit_slugs(&w.v, &ohne).unwrap(), ohne);
    }

    #[test]
    fn speichern_creates_cross_process_lock_file() {
        let w = welt();
        let n = anlegen(&w.v, "Sperre", None, &[], &[]).unwrap();
        speichern(&w.v, n.id, "Hallo\n", &n.stand).unwrap();
        assert!(w
            .v
            .root()
            .join(crate::vault::LOCAL_DIR)
            .join("notizen.lock")
            .exists());
    }

    #[test]
    fn verweis_ziele_excludes_withheld_exam_lessons() {
        let w = welt();
        let lektion = Id::new();
        let pruefung = Id::new();
        let l_dir = w.v.path("faecher/test/lektionen");
        fs::create_dir_all(&l_dir).unwrap();
        fs::write(
            l_dir.join(format!("{lektion}.md")),
            format!("---\nid: {lektion}\ntyp: lektion\nschema: 1\ntitel: Geheime Klausuraufgabe\nfach: {}\n---\n## A {{#s-a}}\nText\n", w.fach),
        )
        .unwrap();
        assert!(verweis_ziele(&w.v).unwrap().iter().any(|z| z.id == lektion));

        let p_dir = w.v.path("faecher/test/pruefungen");
        fs::create_dir_all(&p_dir).unwrap();
        fs::write(
            w.v.path("faecher/test/fach.md"),
            format!(
                "---\nid: {}\ntyp: fach\nschema: 1\ntitel: Test\n---\n",
                w.fach
            ),
        )
        .unwrap();
        fs::write(
            p_dir.join(format!("{pruefung}-p.md")),
            format!("---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {lektion}\n---\n", w.fach),
        )
        .unwrap();
        assert!(!verweis_ziele(&w.v).unwrap().iter().any(|z| z.id == lektion));
    }

    #[test]
    fn anlegen_in_and_verschieben_reject_traversal_and_hidden_folders() {
        let w = welt();
        let n = anlegen(&w.v, "Normale Notiz", None, &[], &[]).unwrap();
        for boese in ["../ausbruch", "a/../../ausbruch", ".lern", "ordner/.hidden"] {
            assert!(
                anlegen_in(&w.v, "Test", boese, None, &[], &[]).is_err(),
                "anlegen_in should reject {boese}"
            );
            assert!(
                verschieben(&w.v, n.id, boese).is_err(),
                "verschieben should reject {boese}"
            );
        }
        assert!(lesen(&w.v, n.id).is_ok());
    }

    #[test]
    fn ohne_titel_respects_language() {
        assert_eq!(OHNE_TITEL, "Ohne Titel");
        assert_eq!(ohne_titel("de"), "Ohne Titel");
        assert_eq!(ohne_titel("de-AT"), "Ohne Titel");
        assert_eq!(ohne_titel(""), "Ohne Titel");
        assert_eq!(ohne_titel("en"), "Untitled");
        assert_eq!(ohne_titel("  EN-US "), "Untitled");
    }
}
