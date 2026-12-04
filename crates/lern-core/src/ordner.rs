//! Folders below `notizen/`: shelves for notes, without logic (`docs/format/ordner.md`).
//!
//! A folder is a real directory, made here or in Obsidian. The optional `ordner.md` in it says
//! how the folder is shown and which subject new notes take, and it keeps an empty folder in git.
//! Nothing else depends on folders: objects are found by ID, and a note's own frontmatter
//! decides what it belongs to.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_yaml::Value;

use crate::atomic;
use crate::bearbeiten::{setze_zeilen, titel_yaml};
use crate::bruecke::ist_reserviert;
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::notiz::SCHREIBEN;
use crate::objekte::{self, Typ};
use crate::{Id, Vault};

/// The file that describes a folder. A fixed name like `fach.md`, not `<id>-<slug>.md`: it has
/// to survive renaming the folder and be found without reading the others.
pub const DATEI: &str = "ordner.md";
const TYP: &str = "ordner";
/// The folder of spoken thoughts, relative to `notizen/`. It stays what it is.
const GESPERRT: &str = "gedanken";
/// Levels below `notizen/`: more is a tree to dig through, and paths have limits on Windows.
const MAX_EBENEN: usize = 2;
/// The file name of a note is up to 90 characters already.
const MAX_NAME: usize = 40;

/// One real folder below `notizen/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NotizOrdner.ts"))]
pub struct NotizOrdner {
    /// Relative to `notizen/`, with `/`.
    pub pfad: String,
    /// From `ordner.md`, else the name of the folder.
    pub titel: String,
    pub fach: Option<Id>,
    /// Nothing about this folder can be changed.
    pub gesperrt: bool,
}

fn ungueltig(text: impl Into<String>) -> Error {
    Error::InvalidObject(text.into())
}

/// Whether `path` is named like a folder's description. It may still be a note someone called
/// that: the caller looks at `typ`.
pub(crate) fn ist_datei(path: &Path) -> bool {
    path.file_name().is_some_and(|n| n == DATEI)
}

/// A name for a new folder: valid and the same on Windows, Linux and Android, and usable in a
/// link in Obsidian, which refuses `#`, `^` and square brackets in names.
fn name_gueltig(name: &str) -> bool {
    !name.is_empty()
        && name == name.trim()
        && name.chars().count() <= MAX_NAME
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !name
            .chars()
            .any(|c| c.is_control() || r#"/\:*?"<>|#^[]"#.contains(c))
        && !ist_reserviert(name)
}

/// A path that stays inside `notizen/`. Folders made in Obsidian may be named freely, so an
/// existing folder only has to pass this, not [`name_gueltig`].
fn pfad_sicher(pfad: &str) -> bool {
    pfad.split('/').all(|t| {
        !t.is_empty() && t != "." && t != ".." && !t.contains(['\\', ':']) && !t.contains('\0')
    })
}

fn ist_gesperrt(pfad: &str) -> bool {
    pfad.split('/')
        .next()
        .is_some_and(|t| t.eq_ignore_ascii_case(GESPERRT))
}

fn ebenen_erlaubt(pfad: &str) -> Result<()> {
    if pfad.split('/').count() > MAX_EBENEN {
        return Err(ungueltig(format!(
            "folder depth: at most {MAX_EBENEN} levels below notizen/"
        )));
    }
    Ok(())
}

/// The directory of an existing folder.
fn vorhanden(vault: &Vault, pfad: &str) -> Result<PathBuf> {
    let dir = vault.path("notizen").join(pfad);
    if pfad.is_empty() || !pfad_sicher(pfad) || !dir.is_dir() {
        return Err(ungueltig(format!("no folder {pfad}")));
    }
    Ok(dir)
}

fn nicht_gesperrt(pfad: &str) -> Result<()> {
    if ist_gesperrt(pfad) {
        return Err(ungueltig(format!("folder is locked: {pfad}")));
    }
    Ok(())
}

/// The description of a folder; `None` without one, for a broken one and for a note that only
/// happens to have this name.
fn lies(dir: &Path) -> Option<Document> {
    frontmatter::read(&dir.join(DATEI))
        .ok()
        .filter(|d| d.get_str("typ") == Some(TYP))
}

fn fach_in(doc: &Document) -> Option<Id> {
    doc.get_str("fach").and_then(|s| s.trim().parse().ok())
}

fn zeile(pfad: &str, dir: &Path) -> NotizOrdner {
    let doc = lies(dir);
    let name = pfad.rsplit('/').next().unwrap_or(pfad);
    let titel = doc
        .as_ref()
        .and_then(|d| d.get_str("titel"))
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or(name);
    NotizOrdner {
        pfad: pfad.to_string(),
        titel: titel.to_string(),
        fach: doc.as_ref().and_then(fach_in),
        gesperrt: ist_gesperrt(pfad),
    }
}

fn sammle(dir: &Path, basis: &str, out: &mut Vec<NotizOrdner>) -> Result<()> {
    let eintraege = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io(dir)(e)),
    };
    let mut namen = Vec::new();
    for e in eintraege {
        let e = e.map_err(io(dir))?;
        // `.obsidian` and the like are no folders of notes.
        if e.file_type().map_err(io(dir))?.is_dir() {
            if let Some(n) = e.file_name().to_str().filter(|n| !n.starts_with('.')) {
                namen.push(n.to_string());
            }
        }
    }
    namen.sort();
    for name in namen {
        let pfad = match basis {
            "" => name.clone(),
            _ => format!("{basis}/{name}"),
        };
        let unter = dir.join(&name);
        out.push(zeile(&pfad, &unter));
        sammle(&unter, &pfad, out)?;
    }
    Ok(())
}

/// Every folder below `notizen/`, parents before their children.
pub fn alle(vault: &Vault) -> Result<Vec<NotizOrdner>> {
    let mut out = Vec::new();
    sammle(&vault.path("notizen"), "", &mut out)?;
    Ok(out)
}

fn fach_pruefen(vault: &Vault, fach: Id) -> Result<()> {
    objekte::find(vault, fach)?
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Fach.as_str()))
        .map(|_| ())
        .ok_or_else(|| ungueltig(format!("no fach with id {fach}")))
}

/// A sibling folder with this name in any spelling. Windows would merge the two after a sync.
fn name_belegt(eltern: Option<&Path>, name: &str, ausser: Option<&str>) -> bool {
    let klein = name.to_lowercase();
    eltern
        .and_then(|e| std::fs::read_dir(e).ok())
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .any(|n| n.to_lowercase() == klein && ausser != Some(n.as_str()))
}

/// Makes a folder with its description, so it reaches the other devices while it is empty.
pub fn anlegen(vault: &Vault, pfad: &str, fach: Option<Id>) -> Result<NotizOrdner> {
    let pfad = pfad.trim_matches('/');
    if !pfad.split('/').all(name_gueltig) {
        return Err(ungueltig(format!("folder name is not valid: {pfad}")));
    }
    ebenen_erlaubt(pfad)?;
    nicht_gesperrt(pfad)?;
    if let Some(f) = fach {
        fach_pruefen(vault, f)?;
    }
    let _guard = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    let dir = vault.path("notizen").join(pfad);
    let name = pfad.rsplit('/').next().unwrap_or(pfad);
    if name_belegt(dir.parent(), name, None) {
        return Err(ungueltig(format!("folder already exists: {pfad}")));
    }
    let mut doc = Document::new(Id::new(), TYP, name);
    if let Some(f) = fach {
        doc.set("fach", f.to_string());
    }
    frontmatter::write(&dir.join(DATEI), &doc)?;
    Ok(zeile(pfad, &dir))
}

/// Renames a folder in one step. The notes in it keep their names and IDs, nothing refers to a
/// folder. A folder from Obsidian stays without a description.
pub fn umbenennen(vault: &Vault, pfad: &str, name: &str) -> Result<NotizOrdner> {
    let name = name.trim();
    if !name_gueltig(name) {
        return Err(ungueltig(format!("folder name is not valid: {name}")));
    }
    nicht_gesperrt(pfad)?;
    let eltern = pfad.rsplit_once('/').map(|(e, _)| e);
    if eltern.is_none() && ist_gesperrt(name) {
        return Err(ungueltig(format!("folder is locked: {name}")));
    }
    let _guard = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    let alt = vorhanden(vault, pfad)?;
    let neu_pfad = match eltern {
        Some(e) => format!("{e}/{name}"),
        None => name.to_string(),
    };
    let neu = alt.with_file_name(name);
    // The folder itself does not count: another spelling of its own name is fine.
    let bisher = alt.file_name().and_then(|n| n.to_str());
    if name_belegt(alt.parent(), name, bisher) {
        return Err(ungueltig(format!("folder already exists: {neu_pfad}")));
    }
    if pfad != neu_pfad {
        atomic::rename(&alt, &neu)?;
    }
    if lies(&neu).is_some() {
        let (yaml, titel) = titel_yaml(name)?;
        let aenderung = ("titel", Some((yaml, Value::String(titel))));
        setze_zeilen(&neu.join(DATEI), &[aenderung], false, false)?;
    }
    Ok(zeile(&neu_pfad, &neu))
}

/// Sets or removes the subject of a folder; only the learner does that. A folder from Obsidian
/// gets its description here.
pub fn fach_setzen(vault: &Vault, pfad: &str, fach: Option<Id>) -> Result<NotizOrdner> {
    nicht_gesperrt(pfad)?;
    if let Some(f) = fach {
        fach_pruefen(vault, f)?;
    }
    let _guard = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    let dir = vorhanden(vault, pfad)?;
    let datei = dir.join(DATEI);
    if lies(&dir).is_some() {
        let zeile = fach.map(|f| (f.to_string(), Value::String(f.to_string())));
        setze_zeilen(&datei, &[("fach", zeile)], false, false)?;
    } else if let Some(f) = fach {
        if datei.exists() {
            return Err(ungueltig(format!(
                "{pfad}/{DATEI} is no folder description"
            )));
        }
        let name = pfad.rsplit('/').next().unwrap_or(pfad);
        let mut doc = Document::new(Id::new(), TYP, name);
        doc.set("fach", f.to_string());
        frontmatter::write(&datei, &doc)?;
    }
    Ok(zeile(pfad, &dir))
}

/// The subject of a folder, or of the nearest folder above it that has one: a subfolder belongs
/// to the same subject. The ID as it stands in the file, it may be stale.
pub(crate) fn fach_von(vault: &Vault, pfad: &str) -> Option<Id> {
    if pfad.is_empty() || ist_gesperrt(pfad) || !pfad_sicher(pfad) {
        return None;
    }
    let wurzel = vault.path("notizen");
    let mut teile: Vec<&str> = pfad.split('/').collect();
    while !teile.is_empty() {
        let doc = lies(&wurzel.join(teile.join("/")));
        if let Some(f) = doc.as_ref().and_then(fach_in) {
            return Some(f);
        }
        teile.pop();
    }
    None
}

/// The folder of each subject: the one nearest the top, by name among equals.
pub fn faecher_ordner(ordner: &[NotizOrdner]) -> std::collections::BTreeMap<Id, String> {
    let mut out = std::collections::BTreeMap::new();
    for o in ordner {
        if let Some(fach) = o.fach {
            if !o.gesperrt {
                out.entry(fach)
                    .and_modify(|bisher: &mut String| {
                        let bisher_tiefe = bisher.split('/').count();
                        let neu_tiefe = o.pfad.split('/').count();
                        if neu_tiefe < bisher_tiefe
                            || (neu_tiefe == bisher_tiefe && o.pfad < *bisher)
                        {
                            *bisher = o.pfad.clone();
                        }
                    })
                    .or_insert_with(|| o.pfad.clone());
            }
        }
    }
    out
}

/// The folder new notes of a subject go to: the one nearest the top, by name among equals.
/// `None` if no folder says it holds this subject.
pub fn zu_fach(vault: &Vault, fach: Id) -> Result<Option<String>> {
    Ok(faecher_ordner(&alle(vault)?).remove(&fach))
}

/// Derives a clean folder name for a subject title, suitable for `anlegen`.
pub fn ordner_name_aus(titel: &str, belegt: impl Fn(&str) -> bool) -> String {
    let sauber = |s: &str| -> String {
        let mut out = String::new();
        let mut in_space = false;
        for c in s.chars() {
            if c.is_control() || r#"/\:*?"<>|#^[]"#.contains(c) || c.is_whitespace() {
                if !in_space {
                    out.push(' ');
                    in_space = true;
                }
            } else {
                out.push(c);
                in_space = false;
            }
        }
        let trimmed = out.trim();
        trimmed.trim_matches('.').trim().to_string()
    };

    let kuerze = |s: &str, laenge: usize| -> String {
        let chars: Vec<char> = s.chars().collect();
        let cut = if chars.len() > laenge {
            chars[..laenge].iter().collect::<String>()
        } else {
            s.to_string()
        };
        sauber(&cut)
    };

    let mut stamm = kuerze(&sauber(titel), MAX_NAME);
    if stamm.is_empty() {
        stamm = "Bereich".to_string();
    }
    if ist_reserviert(&stamm) {
        stamm = kuerze(&format!("{stamm} Notizen"), MAX_NAME);
    }

    if !belegt(&stamm) {
        return stamm;
    }

    for i in 2.. {
        let zusatz = format!(" {i}");
        let base = kuerze(&stamm, MAX_NAME.saturating_sub(zusatz.chars().count()));
        let name = format!("{base}{zusatz}");
        if !belegt(&name) {
            return name;
        }
    }
    stamm
}

/// The folder of a subject: either the existing one (`zu_fach`), or a new one made from the
/// subject's title so new notes have a home on disk.
pub fn fuer_fach(vault: &Vault, fach: Id) -> Result<NotizOrdner> {
    if let Some(pfad) = zu_fach(vault, fach)? {
        let dir = vault.path("notizen").join(&pfad);
        if dir.is_dir() {
            return Ok(zeile(&pfad, &dir));
        }
    }
    let obj = objekte::find(vault, fach)?
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Fach.as_str()))
        .ok_or_else(|| ungueltig(format!("no fach with id {fach}")))?;
    // Like the overview: an empty `kurz` falls back to the title the tree shows.
    let titel = ["kurz", "titel"]
        .into_iter()
        .filter_map(|k| obj.doc.get_str(k).map(str::trim))
        .find(|s| !s.is_empty())
        .unwrap_or("Bereich");

    let wurzel = vault.path("notizen");
    let name = ordner_name_aus(titel, |n| name_belegt(Some(&wurzel), n, None));
    anlegen(vault, &name, Some(fach))
}

/// Makes an existing folder a field ("Bereich", a subject without an exam): creates the subject
/// with the folder's title and assigns the folder to it in one step.
pub fn als_bereich(vault: &Vault, pfad: &str) -> Result<NotizOrdner> {
    let pfad = pfad.trim_matches('/');
    nicht_gesperrt(pfad)?;
    let dir = vorhanden(vault, pfad)?;
    let current = zeile(pfad, &dir);
    if current.fach.is_some() {
        return Err(ungueltig(format!("folder already has a subject: {pfad}")));
    }
    let fach_id_str = crate::anlegen::fach_anlegen(vault, &current.titel, false)?;
    let fach: Id = fach_id_str
        .parse()
        .map_err(|_| ungueltig("invalid fach id created"))?;
    match fach_setzen(vault, pfad, Some(fach)) {
        Ok(ordner) => Ok(ordner),
        Err(e) => {
            let _ = crate::anlegen::fach_zuruecknehmen(vault, &fach_id_str);
            Err(e)
        }
    }
}

/// Undoes making a folder a field: removes the subject from the folder and takes back the subject.
pub fn bereich_zuruecknehmen(vault: &Vault, pfad: &str, fach: Id) -> Result<NotizOrdner> {
    let pfad = pfad.trim_matches('/');
    nicht_gesperrt(pfad)?;
    let dir = vorhanden(vault, pfad)?;
    if zeile(pfad, &dir).fach != Some(fach) {
        return Err(ungueltig(format!("folder {pfad} is not the field {fach}")));
    }
    let ordner = fach_setzen(vault, pfad, None)?;
    // The subject refuses once something lies in it; then the folder keeps it, nothing half done.
    if let Err(e) = crate::anlegen::fach_zuruecknehmen(vault, &fach.to_string()) {
        fach_setzen(vault, pfad, Some(fach))?;
        return Err(e);
    }
    Ok(ordner)
}

/// The directory for a note going to `pfad` (relative to `notizen/`, empty for `notizen/` itself).
/// Only thoughts go to the locked folder, they can come back to it after being moved out.
pub(crate) fn ziel(vault: &Vault, pfad: &str, gedanke: bool) -> Result<PathBuf> {
    if pfad.is_empty() {
        return Ok(vault.path("notizen"));
    }
    ebenen_erlaubt(pfad)?;
    if !gedanke {
        nicht_gesperrt(pfad)?;
    }
    vorhanden(vault, pfad)
}

/// The directory a move is taken back to. It held the note a moment ago, so the limits for new
/// moves do not apply, a folder from Obsidian may be deeper. Gone by now, it comes back.
pub(crate) fn ziel_zurueck(vault: &Vault, pfad: &str) -> Result<PathBuf> {
    if !pfad.is_empty() && !pfad_sicher(pfad) {
        return Err(ungueltig(format!("no folder {pfad}")));
    }
    let dir = vault.path("notizen").join(pfad);
    std::fs::create_dir_all(&dir).map_err(io(&dir))?;
    Ok(dir)
}

/// `dir` relative to `base`, with `/`; empty if they are the same.
pub(crate) fn unterpfad(base: &Path, dir: &Path) -> String {
    dir.strip_prefix(base)
        .map(|p| {
            p.components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notizen;
    use std::fs;

    fn vault() -> (tempfile::TempDir, Vault, Id) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Mechanik", None).unwrap();
        (dir, v, fach.id().unwrap())
    }

    #[test]
    fn a_new_folder_has_its_description_and_shows_up() {
        let (_d, v, fach) = vault();
        let o = anlegen(&v, "Mechanik", Some(fach)).unwrap();
        assert_eq!(o.fach, Some(fach));
        assert_eq!(o.titel, "Mechanik");
        let doc = frontmatter::read(&v.path("notizen/Mechanik/ordner.md")).unwrap();
        assert_eq!(doc.get_str("typ"), Some("ordner"));
        assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
        assert!(doc.id().is_some());
        anlegen(&v, "Mechanik/Wellen", None).unwrap();
        let pfade: Vec<_> = alle(&v).unwrap().into_iter().map(|o| o.pfad).collect();
        assert_eq!(pfade, ["Mechanik", "Mechanik/Wellen"]);
    }

    #[test]
    fn a_folder_from_obsidian_counts_the_same() {
        let (_d, v, fach) = vault();
        fs::create_dir_all(v.path("notizen/Aus Obsidian/.versteckt")).unwrap();
        let alle_ordner = alle(&v).unwrap();
        assert_eq!(alle_ordner.len(), 1, "hidden folders are not listed");
        assert_eq!(alle_ordner[0].titel, "Aus Obsidian");
        assert_eq!(alle_ordner[0].fach, None);

        let n = notizen::anlegen(&v, "Frei", None, &[], &[]).unwrap();
        assert_eq!(
            notizen::verschieben(&v, n.id, "Aus Obsidian").unwrap().fach,
            None
        );
        assert!(!v.path("notizen/Aus Obsidian/ordner.md").exists());

        // A subject is the one thing that needs the file.
        fach_setzen(&v, "Aus Obsidian", None).unwrap();
        assert!(!v.path("notizen/Aus Obsidian/ordner.md").exists());
        assert_eq!(
            fach_setzen(&v, "Aus Obsidian", Some(fach)).unwrap().fach,
            Some(fach)
        );
        assert_eq!(fach_setzen(&v, "Aus Obsidian", None).unwrap().fach, None);
    }

    #[test]
    fn names_stay_short_and_portable_and_two_levels_are_the_limit() {
        let (_d, v, _) = vault();
        for name in [
            "",
            " vorne",
            ".versteckt",
            "punkt.",
            "a\\b",
            "a:b",
            "con",
            "lpt1.txt",
            "mit#raute",
            "[klammer]",
            &"x".repeat(41),
            "../raus",
            "a//b",
        ] {
            let e = anlegen(&v, name, None).unwrap_err().to_string();
            assert!(e.contains("folder name"), "{name}: {e}");
        }
        anlegen(&v, &"ä".repeat(40), None).unwrap();
        anlegen(&v, "a/b", None).unwrap();
        let e = anlegen(&v, "a/b/c", None).unwrap_err().to_string();
        assert!(e.contains("folder depth"), "{e}");
        assert!(anlegen(&v, "a", None)
            .unwrap_err()
            .to_string()
            .contains("exists"));
    }

    #[test]
    fn renaming_moves_the_notes_along_and_keeps_their_ids() {
        let (_d, v, fach) = vault();
        anlegen(&v, "Alt", Some(fach)).unwrap();
        anlegen(&v, "Alt/Unter", None).unwrap();
        let n = notizen::anlegen_in(&v, "Drin", "Alt/Unter", None, &[], &[]).unwrap();
        let o = umbenennen(&v, "Alt", "Neu").unwrap();
        assert_eq!((o.pfad.as_str(), o.titel.as_str()), ("Neu", "Neu"));
        assert_eq!(o.fach, Some(fach));
        assert!(notizen::lesen(&v, n.id)
            .unwrap()
            .pfad
            .starts_with("notizen/Neu/Unter/"));

        anlegen(&v, "Anders", None).unwrap();
        assert!(umbenennen(&v, "Neu", "Anders")
            .unwrap_err()
            .to_string()
            .contains("exists"));
        assert!(umbenennen(&v, "Fehlt", "X")
            .unwrap_err()
            .to_string()
            .contains("no folder"));
        assert!(umbenennen(&v, "..", "X").is_err());
        assert!(umbenennen(&v, "Neu/Unter", "Tief").is_ok());
    }

    #[test]
    fn only_the_case_of_a_name_can_change_too() {
        let (_d, v, _) = vault();
        anlegen(&v, "mechanik", None).unwrap();
        let o = umbenennen(&v, "mechanik", "Mechanik").unwrap();
        assert_eq!(o.pfad, "Mechanik");
        let namen: Vec<_> = alle(&v).unwrap().into_iter().map(|o| o.pfad).collect();
        assert_eq!(namen, ["Mechanik"]);
    }

    #[test]
    fn the_folder_of_thoughts_stays_locked() {
        let (_d, v, fach) = vault();
        let g = notizen::gedanke_sammeln(&v, "Hm.", None, "x").unwrap();
        let liste = alle(&v).unwrap();
        assert_eq!(liste.len(), 1);
        assert!(liste[0].gesperrt);

        for e in [
            anlegen(&v, "gedanken/neu", None).unwrap_err(),
            anlegen(&v, "Gedanken", None).unwrap_err(),
            umbenennen(&v, "gedanken", "x").unwrap_err(),
            fach_setzen(&v, "gedanken", Some(fach)).unwrap_err(),
        ] {
            assert!(e.to_string().contains("locked"), "{e}");
        }
        anlegen(&v, "Frei", None).unwrap();
        let e = umbenennen(&v, "Frei", "gedanken").unwrap_err();
        assert!(e.to_string().contains("locked"), "{e}");

        // A plain note does not go in, a thought may leave and come back.
        let n = notizen::anlegen(&v, "Normal", None, &[], &[]).unwrap();
        assert!(notizen::verschieben(&v, n.id, "gedanken").is_err());
        assert!(notizen::lesen(&v, n.id)
            .unwrap()
            .pfad
            .starts_with("notizen/0"));
        notizen::verschieben(&v, g.id, "Frei").unwrap();
        notizen::verschieben(&v, g.id, "gedanken").unwrap();

        // A description by hand gives it no subject.
        fs::write(
            v.path("notizen/gedanken/ordner.md"),
            format!(
                "---\nid: {}\ntyp: ordner\nschema: 1\ntitel: G\nfach: {fach}\n---\n",
                Id::new()
            ),
        )
        .unwrap();
        assert_eq!(fach_von(&v, "gedanken"), None);
        assert_eq!(zu_fach(&v, fach).unwrap(), None);
    }

    #[test]
    fn a_subfolder_belongs_to_the_subject_above_it() {
        let (_d, v, fach) = vault();
        anlegen(&v, "M", Some(fach)).unwrap();
        anlegen(&v, "M/Wellen", None).unwrap();
        assert_eq!(fach_von(&v, "M/Wellen"), Some(fach));
        assert_eq!(fach_von(&v, ""), None);
        assert_eq!(fach_von(&v, "../x"), None);
    }

    #[test]
    fn the_folder_of_a_subject_is_the_one_nearest_the_top() {
        let (_d, v, fach) = vault();
        assert_eq!(zu_fach(&v, fach).unwrap(), None);
        anlegen(&v, "A", None).unwrap();
        anlegen(&v, "A/Tief", Some(fach)).unwrap();
        assert_eq!(zu_fach(&v, fach).unwrap().as_deref(), Some("A/Tief"));
        anlegen(&v, "Z", Some(fach)).unwrap();
        anlegen(&v, "B", Some(fach)).unwrap();
        assert_eq!(zu_fach(&v, fach).unwrap().as_deref(), Some("B"));
    }

    #[test]
    fn an_unknown_subject_is_refused() {
        let (_d, v, _) = vault();
        let fremd = Id::new();
        assert!(anlegen(&v, "A", Some(fremd)).is_err());
        anlegen(&v, "A", None).unwrap();
        assert!(fach_setzen(&v, "A", Some(fremd)).is_err());
    }

    #[test]
    fn a_broken_description_or_a_note_of_that_name_is_no_description() {
        let (_d, v, fach) = vault();
        fs::create_dir(v.path("notizen/K")).unwrap();
        fs::write(v.path("notizen/K/ordner.md"), "---\n<<<<<<< HEAD\n---\n").unwrap();
        let o = &alle(&v).unwrap()[0];
        assert_eq!((o.titel.as_str(), o.fach), ("K", None));
        assert!(
            fach_setzen(&v, "K", Some(fach)).is_err(),
            "never overwritten"
        );
        assert!(fs::read_to_string(v.path("notizen/K/ordner.md"))
            .unwrap()
            .contains("<<<"));
    }

    #[test]
    fn derives_clean_and_portable_folder_names() {
        let belegt_leer = |_s: &str| false;
        assert_eq!(
            ordner_name_aus("E4: Festkörper / Teil [1]", belegt_leer),
            "E4 Festkörper Teil 1"
        );
        assert_eq!(ordner_name_aus("...Punkt.", belegt_leer), "Punkt");
        assert_eq!(ordner_name_aus("#^", belegt_leer), "Bereich");
        assert_eq!(ordner_name_aus("con", belegt_leer), "con Notizen");
        assert_eq!(
            ordner_name_aus(&"x".repeat(60), belegt_leer)
                .chars()
                .count(),
            40
        );

        let belegt_e4 = |s: &str| s.eq_ignore_ascii_case("e4");
        assert_eq!(ordner_name_aus("E4", belegt_e4), "E4 2");

        let belegt_mehr = |s: &str| s.eq_ignore_ascii_case("e4") || s.eq_ignore_ascii_case("e4 2");
        assert_eq!(ordner_name_aus("E4", belegt_mehr), "E4 3");

        let langes_y = "y".repeat(40);
        let belegt_y = |s: &str| s == langes_y;
        let ergebnis = ordner_name_aus(&langes_y, belegt_y);
        assert_eq!(ergebnis.chars().count(), 40);
        assert_eq!(ergebnis, format!("{} 2", "y".repeat(38)));
    }

    #[test]
    fn makes_folder_for_subject_and_reuses_existing() {
        let (_d, v, fach) = vault();
        let o = fuer_fach(&v, fach).unwrap();
        assert_eq!(o.pfad, "Mechanik");
        assert_eq!(o.fach, Some(fach));

        // Calling again reuses the existing folder.
        let wieder = fuer_fach(&v, fach).unwrap();
        assert_eq!(wieder.pfad, "Mechanik");
    }

    #[test]
    fn turns_folder_into_field_and_undo_takes_it_back() {
        let (_d, v, _) = vault();
        anlegen(&v, "Wellen", None).unwrap();
        let o = als_bereich(&v, "Wellen").unwrap();
        assert!(o.fach.is_some());
        let fach = o.fach.unwrap();
        assert_eq!(o.titel, "Wellen");

        // Undo
        let zurueck = bereich_zuruecknehmen(&v, "Wellen", fach).unwrap();
        assert_eq!(zurueck.fach, None);
    }

    fn faecher_anzahl(v: &Vault) -> usize {
        objekte::list(v, Typ::Fach).unwrap().0.len()
    }

    #[test]
    fn a_field_that_fails_leaves_no_subject_behind() {
        let (_d, v, fach) = vault();
        fs::create_dir(v.path("notizen/Wellen")).unwrap();
        fs::write(
            v.path("notizen/Wellen/ordner.md"),
            "---\nid: x\ntyp: notiz\ntitel: Wellen\n---\n",
        )
        .unwrap();
        assert!(als_bereich(&v, "Wellen").is_err());
        assert_eq!(faecher_anzahl(&v), 1, "the new subject is taken back");

        anlegen(&v, "Mechanik", Some(fach)).unwrap();
        assert!(als_bereich(&v, "Mechanik").is_err());
        assert!(als_bereich(&v, "Fehlt").is_err());
        assert_eq!(faecher_anzahl(&v), 1);
    }

    #[test]
    fn undo_of_a_field_with_something_in_it_keeps_the_folder_assigned() {
        let (_d, v, andere) = vault();
        anlegen(&v, "Wellen", None).unwrap();
        let fach = als_bereich(&v, "Wellen").unwrap().fach.unwrap();
        let dir = crate::uebersicht::fach_verzeichnis(&v, &fach.to_string())
            .unwrap()
            .unwrap();
        fs::create_dir(dir.join("thema")).unwrap();

        assert!(bereich_zuruecknehmen(&v, "Wellen", fach).is_err());
        assert_eq!(zu_fach(&v, fach).unwrap().as_deref(), Some("Wellen"));
        assert!(
            bereich_zuruecknehmen(&v, "Wellen", andere).is_err(),
            "only the field the folder has"
        );
        assert_eq!(fach_von(&v, "Wellen"), Some(fach));
    }

    #[test]
    fn an_empty_short_name_falls_back_to_the_title() {
        let (_d, v, _) = vault();
        let mut o = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        o.doc.set("kurz", "  ");
        frontmatter::write(&o.path, &o.doc).unwrap();
        assert_eq!(fuer_fach(&v, o.id().unwrap()).unwrap().pfad, "Optik");
    }
}
