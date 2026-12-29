//! Creating and loading the object types of `docs/FORMAT.md`. Callers find objects
//! by ID; the folder and the slug in the file name are an implementation detail.

use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;

use serde::Serialize;

use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::slug::{file_name, slug};
use crate::{Id, Vault};

mod lesepuffer;

use lesepuffer::Stempel;

/// Reads a frontmatter file through the shared in-memory buffer (`lesepuffer`), keeping its
/// exact error and stamp-invalidation semantics.
pub(crate) fn lies_gepuffert(path: &Path) -> Result<Arc<Document>> {
    let stempel = std::fs::symlink_metadata(path)
        .ok()
        .filter(|m| m.is_file())
        .and_then(|m| {
            Some(Stempel {
                laenge: m.len(),
                geaendert: m.modified().ok()?,
            })
        });
    lesepuffer::lies(path, stempel)
}

/// Folders that can hold objects. Logs and applets are not objects.
const OBJECT_ROOTS: &[&str] = &["faecher", "notizen", "knoten", "quellen"];
const FACH_FILE: &str = "fach.md";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Typ {
    Fach,
    Thema,
    Pruefung,
    Knoten,
    Notiz,
    Quelle,
    Lektion,
    Karte,
}

impl Typ {
    pub const ALL: [Typ; 8] = [
        Typ::Fach,
        Typ::Thema,
        Typ::Pruefung,
        Typ::Knoten,
        Typ::Notiz,
        Typ::Quelle,
        Typ::Lektion,
        Typ::Karte,
    ];

    /// Value of the `typ` frontmatter field.
    pub fn as_str(self) -> &'static str {
        match self {
            Typ::Fach => "fach",
            Typ::Thema => "thema",
            Typ::Pruefung => "pruefung",
            Typ::Knoten => "knoten",
            Typ::Notiz => "notiz",
            Typ::Quelle => "quelle",
            Typ::Lektion => "lektion",
            Typ::Karte => "karte",
        }
    }

    /// Subfolder inside the subject folder, for types that always belong to a subject.
    fn fach_subdir(self) -> Option<&'static str> {
        match self {
            Typ::Thema => Some("themen"),
            Typ::Pruefung => Some("pruefungen"),
            Typ::Lektion => Some("lektionen"),
            Typ::Karte => Some("karten"),
            _ => None,
        }
    }
}

impl fmt::Display for Typ {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Typ {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self> {
        Typ::ALL
            .into_iter()
            .find(|t| t.as_str() == s)
            .ok_or_else(|| Error::InvalidObject(format!("unknown type {s:?}")))
    }
}

/// A loaded object together with the file it lives in.
#[derive(Debug, Clone)]
pub struct Objekt {
    pub path: PathBuf,
    pub doc: Document,
}

impl Objekt {
    pub fn id(&self) -> Option<Id> {
        self.doc.id()
    }

    pub fn titel(&self) -> &str {
        self.doc.get_str("titel").unwrap_or_default()
    }
}

/// Creates a new object with a fresh ID and writes it atomically.
/// `fach` is required for thema, pruefung, lektion and karte and optional for
/// knoten, notiz and quelle; for a fach itself it is rejected.
pub fn create(vault: &Vault, typ: Typ, titel: &str, fach: Option<Id>) -> Result<Objekt> {
    let titel = titel.trim();
    if titel.is_empty() {
        return Err(Error::InvalidObject("title must not be empty".into()));
    }
    let id = Id::new();
    let mut doc = Document::new(id, typ.as_str(), titel);

    let path = match typ {
        Typ::Fach => {
            if fach.is_some() {
                return Err(Error::InvalidObject("a fach has no parent fach".into()));
            }
            vault
                .path("faecher")
                .join(format!("{id}-{}", slug(titel)))
                .join(FACH_FILE)
        }
        _ => {
            let fach_dir = match fach {
                Some(fid) => Some(fach_dir(vault, fid)?),
                None => None,
            };
            if let Some(fid) = fach {
                doc.set("fach", fid.to_string());
            }
            let dir = match (typ.fach_subdir(), fach_dir) {
                (Some(sub), Some(dir)) => dir.join(sub),
                (Some(_), None) => {
                    return Err(Error::InvalidObject(format!("{typ} needs a fach")));
                }
                (None, _) => vault.path(match typ {
                    Typ::Knoten => "knoten",
                    Typ::Quelle => "quellen",
                    _ => "notizen",
                }),
            };
            dir.join(file_name(&id, titel))
        }
    };
    frontmatter::write(&path, &doc)?;
    Ok(Objekt { path, doc })
}

/// Folder of the fach with this ID; fails if the ID is unknown or not a fach.
fn fach_dir(vault: &Vault, id: Id) -> Result<PathBuf> {
    let found = find(vault, id)?
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Fach.as_str()))
        .ok_or_else(|| Error::InvalidObject(format!("no fach with id {id}")))?;
    found
        .path
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| Error::InvalidObject(format!("fach {id} has no folder")))
}

/// Finds an object by ID. Looks at file names first and only reads the matching
/// file, so an unrelated broken file does not get in the way.
pub fn find(vault: &Vault, id: Id) -> Result<Option<Objekt>> {
    let prefix = format!("{id}-");
    for path in markdown_files(vault)? {
        if !is_candidate(&path, &prefix) {
            continue;
        }
        let doc = frontmatter::read(&path)?;
        // The file name is only a hint; the ID in the frontmatter decides.
        if doc.id() == Some(id) {
            return Ok(Some(Objekt { path, doc }));
        }
    }
    Ok(None)
}

/// A file that `list` skipped because it could not be read.
#[derive(Debug, Clone)]
pub struct Warnung {
    pub path: PathBuf,
    pub message: String,
}

/// All objects of one type, sorted by ID (that is: by creation time).
/// Files that cannot be read or parsed are skipped and reported, not fatal: one
/// hand-edited file must not hide the rest of the vault.
///
/// Archived lessons (`archiv`) are left out; [`list_mit_archiv`] has them.
pub fn list(vault: &Vault, typ: Typ) -> Result<(Vec<Objekt>, Vec<Warnung>)> {
    let (mut out, warnings) = list_mit_archiv(vault, typ)?;
    if typ == Typ::Lektion {
        // A damaged journal must not hide the lessons: then nothing counts as archived.
        let archiv = crate::archiv::archivierte(vault).unwrap_or_default();
        out.retain(|o| !o.id().is_some_and(|id| archiv.contains(&id)));
    }
    Ok((out, warnings))
}

/// [`list`] including archived lessons.
pub fn list_mit_archiv(vault: &Vault, typ: Typ) -> Result<(Vec<Objekt>, Vec<Warnung>)> {
    let mut out = Vec::new();
    let mut warnings = Vec::new();
    for (path, stempel) in gestempelt(vault)? {
        let doc = match lesepuffer::lies(&path, stempel) {
            Ok(doc) => doc,
            // Any per-file failure (broken frontmatter, invalid UTF-8, unreadable
            // file) is a warning; only walking the folders may abort the listing.
            Err(e) => {
                warnings.push(Warnung {
                    path,
                    message: e.to_string(),
                });
                continue;
            }
        };
        if doc.get_str("typ") == Some(typ.as_str()) && doc.id().is_some() {
            out.push(Objekt {
                path,
                doc: doc.as_ref().clone(),
            });
        }
    }
    out.sort_by_key(|o| o.doc.id());
    Ok((out, warnings))
}

/// Every readable object of the vault, read once. For callers that need several types, so they
/// do not walk the vault per type; files that cannot be read are skipped like in [`list`].
pub(crate) fn alle(vault: &Vault) -> Result<Vec<Objekt>> {
    Ok(gestempelt(vault)?
        .into_iter()
        .filter_map(|(path, stempel)| {
            let doc = lesepuffer::lies(&path, stempel).ok()?;
            Some(Objekt {
                path,
                doc: doc.as_ref().clone(),
            })
        })
        .collect())
}

/// One ID in several files. Rule 1 says that cannot be: it happens when two devices move the same
/// note to different folders and both sides are kept, or by copying a file by hand. Which file
/// counts then depends on the order of a directory listing, so it has to be reported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DoppelteId.ts"))]
pub struct DoppelteId {
    pub id: Id,
    /// Relative to the vault root, with `/`, sorted.
    pub pfade: Vec<String>,
}

/// The IDs that occur more than once among these files, sorted by ID.
pub(crate) fn doppelte(dateien: impl IntoIterator<Item = (Id, String)>) -> Vec<DoppelteId> {
    let mut je_id: BTreeMap<Id, Vec<String>> = BTreeMap::new();
    for (id, pfad) in dateien {
        je_id.entry(id).or_default().push(pfad);
    }
    je_id
        .into_iter()
        .filter(|(_, pfade)| pfade.len() > 1)
        .map(|(id, mut pfade)| {
            pfade.sort();
            DoppelteId { id, pfade }
        })
        .collect()
}

/// Every ID of the object folders that stands in more than one file. The bin is no object
/// folder: a deleted note and its copy from another device are no duplicates.
pub fn doppelte_ids(vault: &Vault) -> Result<Vec<DoppelteId>> {
    let dateien = alle(vault)?.into_iter().filter_map(|o| {
        let id = o.id()?;
        Some((id, crate::notiz::relativ(vault, &o.path)))
    });
    Ok(doppelte(dateien))
}

/// The ID of a file named `<id>-<slug>.md` and the name without its ending. Only the name: this
/// runs while typing and must not read files.
pub(crate) fn name_mit_id(path: &Path) -> Option<(Id, String)> {
    let stamm = path.file_stem()?.to_str()?;
    let id = stamm.get(..26)?.parse().ok()?;
    stamm[26..]
        .starts_with('-')
        .then(|| (id, stamm.to_string()))
}

/// [`name_mit_id`] of every object file: what a link needs so that Obsidian finds its target.
pub(crate) fn dateinamen(vault: &Vault) -> Result<HashMap<Id, String>> {
    Ok(markdown_files(vault)?
        .iter()
        .filter_map(|p| name_mit_id(p))
        .collect())
}

fn is_candidate(path: &Path, prefix: &str) -> bool {
    let name = |p: &Path| p.file_name().map(|n| n.to_string_lossy().into_owned());
    match name(path) {
        Some(n) if n == FACH_FILE => path
            .parent()
            .and_then(name)
            .is_some_and(|d| d.starts_with(prefix)),
        Some(n) => n.starts_with(prefix),
        None => false,
    }
}

fn markdown_files(vault: &Vault) -> Result<Vec<PathBuf>> {
    Ok(gestempelt(vault)?.into_iter().map(|(p, _)| p).collect())
}

/// Every `.md` file of the object folders in sorted order, with what the listing says about it.
fn gestempelt(vault: &Vault) -> Result<Vec<(PathBuf, Option<Stempel>)>> {
    let mut out = Vec::new();
    for root in OBJECT_ROOTS {
        sammle(&vault.path(root), &mut out)?;
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

/// All `.md` files below `dir`, recursively; a missing `dir` is empty.
pub(crate) fn collect(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    let mut gestempelt = Vec::new();
    sammle(dir, &mut gestempelt)?;
    out.extend(gestempelt.into_iter().map(|(p, _)| p));
    Ok(())
}

/// The walk behind [`collect`]. Asks the entries instead of the paths: on Windows the listing
/// already holds type, length and time, a question per path opens each file once more.
fn sammle(dir: &Path, out: &mut Vec<(PathBuf, Option<Stempel>)>) -> Result<()> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io(dir)(e)),
    };
    for entry in entries {
        let entry = entry.map_err(io(dir))?;
        let path = entry.path();
        // `file_type` does not follow symlinks: prevents vault escape and symlink cycles.
        let art = entry.file_type().map_err(io(&path))?;
        if art.is_dir() {
            sammle(&path, out)?;
        } else if art.is_file() && path.extension().is_some_and(|x| x == "md") {
            let stempel = entry.metadata().ok().and_then(|m| {
                Some(Stempel {
                    laenge: m.len(),
                    geaendert: m.modified().ok()?,
                })
            });
            out.push((path, stempel));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    #[test]
    fn every_type_roundtrips_through_find() {
        let (_dir, v) = vault();
        let fach = create(&v, Typ::Fach, "Festkörperphysik", None).unwrap();
        let fid = fach.id().unwrap();
        assert!(fach.path.ends_with("fach.md"));
        for typ in Typ::ALL.into_iter().filter(|t| *t != Typ::Fach) {
            let o = create(&v, typ, "Bloch-Theorem", Some(fid)).unwrap();
            let back = find(&v, o.id().unwrap()).unwrap().expect("found");
            assert_eq!(back.doc, o.doc);
            assert_eq!(back.path, o.path);
            assert_eq!(back.doc.get_str("typ"), Some(typ.as_str()));
            assert_eq!(back.doc.get_str("fach"), Some(fid.to_string().as_str()));
            assert_eq!(back.titel(), "Bloch-Theorem");
        }
        let fach_back = find(&v, fid).unwrap().unwrap();
        assert_eq!(fach_back.doc, fach.doc);
    }

    #[test]
    fn placement_follows_format_spec() {
        let (_dir, v) = vault();
        let fach = create(&v, Typ::Fach, "Quantenmechanik", None).unwrap();
        let fid = fach.id().unwrap();
        let thema = create(&v, Typ::Thema, "Streuung", Some(fid)).unwrap();
        let pruefung = create(&v, Typ::Pruefung, "Juli", Some(fid)).unwrap();
        let notiz = create(&v, Typ::Notiz, "Idee", None).unwrap();
        let knoten = create(&v, Typ::Knoten, "Impuls", None).unwrap();
        let quelle = create(&v, Typ::Quelle, "Skript", None).unwrap();
        let fach_dir = fach.path.parent().unwrap();
        assert!(thema.path.starts_with(fach_dir.join("themen")));
        assert!(pruefung.path.starts_with(fach_dir.join("pruefungen")));
        assert!(notiz.path.starts_with(v.path("notizen")));
        assert!(knoten.path.starts_with(v.path("knoten")));
        assert!(quelle.path.starts_with(v.path("quellen")));
        let name = thema.path.file_name().unwrap().to_string_lossy();
        assert_eq!(name, format!("{}-streuung.md", thema.id().unwrap()));
        assert_eq!(notiz.doc.get_str("fach"), None);
    }

    #[test]
    fn list_filters_by_type_and_sorts_by_creation() {
        let (_dir, v) = vault();
        let fach = create(&v, Typ::Fach, "Analysis", None).unwrap();
        let a = create(&v, Typ::Notiz, "Erste", None).unwrap();
        let b = create(&v, Typ::Notiz, "Zweite", None).unwrap();
        create(&v, Typ::Knoten, "Anderer Typ", None).unwrap();
        let (notizen, warnings) = list(&v, Typ::Notiz).unwrap();
        assert!(warnings.is_empty());
        let ids: Vec<_> = notizen.iter().map(|o| o.id().unwrap()).collect();
        let mut expected = vec![a.id().unwrap(), b.id().unwrap()];
        expected.sort();
        assert_eq!(ids, expected);
        let faecher = list(&v, Typ::Fach).unwrap().0;
        assert_eq!(faecher.len(), 1);
        assert_eq!(faecher[0].id(), fach.id());
        assert!(list(&v, Typ::Quelle).unwrap().0.is_empty());
    }

    #[test]
    fn list_skips_broken_files_and_reports_them() {
        let (_dir, v) = vault();
        let ok = create(&v, Typ::Notiz, "Heil", None).unwrap();
        let broken = v.path("notizen").join("kaputt.md");
        std::fs::write(&broken, "---\ntitel: nie geschlossen\n").unwrap();
        let (found, warnings) = list(&v, Typ::Notiz).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id(), ok.id());
        assert_eq!(warnings.len(), 1);
        assert_eq!(warnings[0].path, broken);
        assert!(warnings[0].message.contains("frontmatter"));
    }

    #[test]
    fn list_skips_files_without_valid_utf8_and_reports_them() {
        let (_dir, v) = vault();
        let ok = create(&v, Typ::Notiz, "Heil", None).unwrap();
        let latin1 = v.path("notizen").join("latin1.md");
        std::fs::write(&latin1, b"---\ntitel: Gr\xf6\xdfe\n---\n").unwrap();
        let (found, warnings) = list(&v, Typ::Notiz).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id(), ok.id());
        assert_eq!(warnings.len(), 1);
        assert_eq!(warnings[0].path, latin1);
    }

    #[test]
    fn unknown_fields_survive_a_rewrite() {
        let (_dir, v) = vault();
        let n = create(&v, Typ::Notiz, "Mit Extra", None).unwrap();
        let mut text = std::fs::read_to_string(&n.path).unwrap();
        text = text.replacen("---\n", "---\nobsidian_tag: x\n", 1);
        text.push_str("Eigener Text.\n");
        std::fs::write(&n.path, text).unwrap();

        let mut loaded = find(&v, n.id().unwrap()).unwrap().unwrap();
        loaded.doc.set("themen", vec!["a".to_string()]);
        frontmatter::write(&loaded.path, &loaded.doc).unwrap();

        let again = find(&v, n.id().unwrap()).unwrap().unwrap();
        assert_eq!(again.doc.get_str("obsidian_tag"), Some("x"));
        assert!(again.doc.body.contains("Eigener Text."));
    }

    #[test]
    fn rejects_bad_input() {
        let (_dir, v) = vault();
        assert!(create(&v, Typ::Notiz, "   ", None).is_err());
        // thema, pruefung and lektion need a fach
        assert!(create(&v, Typ::Thema, "Ohne Fach", None).is_err());
        assert!(create(&v, Typ::Lektion, "Ohne Fach", None).is_err());
        // unknown fach id
        assert!(create(&v, Typ::Thema, "X", Some(Id::new())).is_err());
        // a notiz is not a fach
        let n = create(&v, Typ::Notiz, "N", None).unwrap();
        assert!(create(&v, Typ::Thema, "X", n.id()).is_err());
        let f = create(&v, Typ::Fach, "F", None).unwrap();
        assert!(create(&v, Typ::Fach, "G", f.id()).is_err());
        assert_eq!(find(&v, Id::new()).unwrap().map(|o| o.path), None);
    }

    #[test]
    fn typ_parses_its_own_names() {
        for t in Typ::ALL {
            assert_eq!(t.to_string().parse::<Typ>().unwrap(), t);
        }
        assert!("ding".parse::<Typ>().is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_and_cycles_are_skipped() {
        let (_dir, v) = vault();
        let draussen = tempfile::tempdir().unwrap();
        std::fs::write(
            draussen.path().join("fremd.md"),
            "---\nschema: 1\nid: 01ARZ3NDEKTSV4RRFFQ69G5FAV\ntyp: notiz\ntitel: Fremd\n---\n",
        )
        .unwrap();
        let notizen = v.path("notizen");
        std::fs::create_dir_all(&notizen).unwrap();
        std::os::unix::fs::symlink(&notizen, notizen.join("loop")).unwrap();
        std::os::unix::fs::symlink(draussen.path(), notizen.join("raus")).unwrap();
        std::os::unix::fs::symlink(draussen.path().join("fremd.md"), notizen.join("link.md"))
            .unwrap();
        let (gefunden, fehler) = list(&v, Typ::Notiz).unwrap();
        assert!(gefunden.is_empty(), "{gefunden:?}");
        assert!(fehler.is_empty(), "{fehler:?}");
    }
}
