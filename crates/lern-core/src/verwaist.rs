//! Lessons whose nodes are gone (#1128). A reset that puts nodes into the trash leaves the
//! lessons naming them behind, and `lern pruefe` then reports every one of them. Here they are
//! found, and the ones that point at nothing any more go to `papierkorb/lektionen/`, below their
//! old path, so each can be put back by hand. Nothing is deleted.
//!
//! A lesson that still names one existing node stays: it still teaches something, and its broken
//! entries are reported, not repaired.

use std::collections::BTreeSet;
use std::path::Path;

use serde::Serialize;
use serde_yaml::Value as Yaml;

use crate::error::{io, Error, Result};
use crate::objekte::{self, Typ};
use crate::{atomic, bruecke, Id, Vault};

pub const PAPIERKORB: &str = "papierkorb/lektionen";

/// A lesson naming at least one node that is not in the vault, or one it cannot read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VerwaisteLektion {
    pub id: Id,
    pub titel: String,
    /// Relative to the vault root, with `/`.
    pub pfad: String,
    /// The IDs in `knoten` that are not in the vault.
    pub fehlend: Vec<Id>,
    /// Entries of `knoten` that are no ID (or `knoten` itself if it is no list).
    pub unlesbar: Vec<String>,
    /// True if every entry is a missing ID: only these go to the trash. An entry that cannot be
    /// read could be a node that is there, so such a lesson stays.
    pub ganz: bool,
}

/// Every lesson with a missing or unreadable node, sorted by ID.
///
/// A node file that cannot be read (say, with conflict markers after a sync) still counts as
/// there when its name carries the ID. An unreadable file without an ID in its name could be any
/// node, so then nothing is decided and the run stops with its path.
pub fn finden(vault: &Vault) -> Result<Vec<VerwaisteLektion>> {
    let (knoten, warnungen) = objekte::list(vault, Typ::Knoten)?;
    let mut da: BTreeSet<Id> = knoten.iter().filter_map(objekte::Objekt::id).collect();
    for w in &warnungen {
        match objekte::name_mit_id(&w.path) {
            Some((id, _)) => {
                da.insert(id);
            }
            None => {
                return Err(Error::Rejected(format!(
                    "{} ist nicht lesbar und trägt keine ID im Namen; erst reparieren ({})",
                    relativ(vault, &w.path),
                    w.message
                )))
            }
        }
    }
    let (lektionen, _) = objekte::list(vault, Typ::Lektion)?;
    let mut out: Vec<VerwaisteLektion> = lektionen
        .iter()
        .filter_map(|o| {
            let text = |y: &Yaml| {
                serde_yaml::to_string(y)
                    .unwrap_or_default()
                    .trim()
                    .to_string()
            };
            let mut fehlend = Vec::new();
            let mut unlesbar = Vec::new();
            let mut gelesen = 0;
            match o.doc.meta.get("knoten")? {
                Yaml::Sequence(liste) => {
                    for y in liste {
                        match y.as_str().and_then(|s| s.trim().parse::<Id>().ok()) {
                            Some(k) => {
                                gelesen += 1;
                                if !da.contains(&k) {
                                    fehlend.push(k);
                                }
                            }
                            None => unlesbar.push(text(y)),
                        }
                    }
                }
                // A single value is no list, even if it holds an ID: not clear what was meant.
                einzeln => unlesbar.push(text(einzeln)),
            }
            if fehlend.is_empty() && unlesbar.is_empty() {
                return None;
            }
            Some(VerwaisteLektion {
                id: o.id()?,
                titel: o.titel().to_string(),
                pfad: relativ(vault, &o.path),
                ganz: unlesbar.is_empty() && fehlend.len() == gelesen,
                fehlend,
                unlesbar,
            })
        })
        .collect();
    out.sort_by_key(|l| l.id);
    Ok(out)
}

/// Moves the lessons without any node left to `papierkorb/lektionen/<old path>` and returns
/// them. All or nothing: if one target exists already, nothing moves, since no file is ever
/// replaced here. Runs under the bridge lock, so an MCP write cannot land in between.
pub fn in_papierkorb(vault: &Vault) -> Result<Vec<VerwaisteLektion>> {
    let _sperre = bruecke::sperre_nehmen(vault)?;
    let weg: Vec<_> = finden(vault)?.into_iter().filter(|l| l.ganz).collect();
    let ziel = |l: &VerwaisteLektion| vault.path(PAPIERKORB).join(&l.pfad);
    if let Some(l) = weg.iter().find(|l| ziel(l).exists()) {
        return Err(Error::InvalidObject(format!(
            "{} already exists",
            ziel(l).display()
        )));
    }
    for l in &weg {
        let nach = ziel(l);
        if let Some(dir) = nach.parent() {
            std::fs::create_dir_all(dir).map_err(io(dir))?;
        }
        atomic::rename(&vault.path(&l.pfad), &nach)?;
    }
    Ok(weg)
}

fn relativ(vault: &Vault, path: &Path) -> String {
    path.strip_prefix(vault.root())
        .unwrap_or(path)
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    fn knoten(v: &Vault) -> Id {
        objekte::create(v, Typ::Knoten, "K", None)
            .unwrap()
            .id()
            .unwrap()
    }

    fn lektion(v: &Vault, titel: &str, knoten: &[Id]) -> String {
        let liste = Yaml::Sequence(knoten.iter().map(|k| k.to_string().into()).collect());
        lektion_mit(v, titel, liste)
    }

    fn lektion_mit(v: &Vault, titel: &str, knoten: Yaml) -> String {
        let fach = objekte::create(v, Typ::Fach, "F", None).unwrap().id();
        let l = objekte::create(v, Typ::Lektion, titel, fach).unwrap();
        let mut doc = l.doc.clone();
        doc.set("knoten", knoten);
        crate::frontmatter::write(&l.path, &doc).unwrap();
        relativ(v, &l.path)
    }

    #[test]
    fn a_lesson_without_any_node_left_goes_to_the_trash_and_nothing_else_moves() {
        let (_d, v) = vault();
        let bleibt = knoten(&v);
        let weg = Id::new();
        let ganz = lektion(&v, "Ganz", &[weg]);
        let halb = lektion(&v, "Halb", &[bleibt, weg]);
        let heil = lektion(&v, "Heil", &[bleibt]);

        let gefunden = finden(&v).unwrap();
        assert_eq!(gefunden.len(), 2);
        assert!(gefunden.iter().all(|l| l.fehlend == vec![weg]));

        let verschoben = in_papierkorb(&v).unwrap();
        assert_eq!(verschoben.len(), 1);
        assert_eq!(verschoben[0].pfad, ganz);
        assert!(!v.path(&ganz).exists());
        assert!(v.path(PAPIERKORB).join(&ganz).is_file());
        assert!(v.path(&halb).is_file() && v.path(&heil).is_file());

        // Once moved, the lesson is no object any more, and a second run moves nothing.
        assert_eq!(finden(&v).unwrap().len(), 1);
        assert!(in_papierkorb(&v).unwrap().is_empty());
    }

    #[test]
    fn a_lesson_already_in_the_trash_is_never_replaced() {
        let (_d, v) = vault();
        let pfad = lektion(&v, "Ganz", &[Id::new()]);
        let alt = v.path(PAPIERKORB).join(&pfad);
        std::fs::create_dir_all(alt.parent().unwrap()).unwrap();
        std::fs::write(&alt, "alt").unwrap();

        assert!(in_papierkorb(&v).is_err());
        assert_eq!(std::fs::read_to_string(&alt).unwrap(), "alt");
        assert!(v.path(&pfad).is_file());
    }

    #[test]
    fn an_unreadable_node_file_with_its_id_in_the_name_counts_as_there() {
        let (_d, v) = vault();
        let k = objekte::create(&v, Typ::Knoten, "K", None).unwrap();
        std::fs::write(
            &k.path,
            "---\n<<<<<<< HEAD\nid: x\n=======\n>>>>>>> b\n---\n",
        )
        .unwrap();
        let pfad = lektion(&v, "L", &[k.id().unwrap()]);

        assert!(finden(&v).unwrap().is_empty());
        assert!(in_papierkorb(&v).unwrap().is_empty());
        assert!(v.path(&pfad).is_file());
    }

    #[test]
    fn an_unreadable_file_without_an_id_in_the_name_stops_the_run() {
        let (_d, v) = vault();
        let pfad = lektion(&v, "L", &[Id::new()]);
        std::fs::write(
            v.path("knoten").join("kaputt.md"),
            "---\n<<<<<<< HEAD\n---\n",
        )
        .unwrap();

        assert!(finden(&v).is_err());
        assert!(in_papierkorb(&v).is_err());
        assert!(v.path(&pfad).is_file());
    }

    #[test]
    fn a_lesson_with_an_entry_that_is_no_id_stays_and_is_listed() {
        let (_d, v) = vault();
        let weg = Id::new();
        let liste = Yaml::Sequence(vec!["kaputt".into(), weg.to_string().into()]);
        let mit_kaputtem = lektion_mit(&v, "Liste", liste);
        let einzeln = lektion_mit(&v, "Einzeln", weg.to_string().into());

        let gefunden = finden(&v).unwrap();
        assert_eq!(gefunden.len(), 2);
        assert!(gefunden.iter().all(|l| !l.ganz && !l.unlesbar.is_empty()));
        assert!(in_papierkorb(&v).unwrap().is_empty());
        assert!(v.path(&mit_kaputtem).is_file() && v.path(&einzeln).is_file());
    }

    #[test]
    fn one_target_in_the_trash_already_moves_nothing_at_all() {
        let (_d, v) = vault();
        let erste = lektion(&v, "Erste", &[Id::new()]);
        let zweite = lektion(&v, "Zweite", &[Id::new()]);
        // Lessons lie in `faecher/<fach>/lektionen/`, so the target needs its folders made.
        assert_eq!(zweite.split('/').count(), 4, "{zweite}");
        let alt = v.path(PAPIERKORB).join(&zweite);
        std::fs::create_dir_all(alt.parent().unwrap()).unwrap();
        std::fs::write(&alt, "alt").unwrap();

        assert!(in_papierkorb(&v).is_err());
        assert!(v.path(&erste).is_file() && v.path(&zweite).is_file());
        assert!(!v.path(PAPIERKORB).join(&erste).exists());

        std::fs::remove_file(&alt).unwrap();
        assert_eq!(in_papierkorb(&v).unwrap().len(), 2);
        assert!(v.path(PAPIERKORB).join(&erste).is_file());
    }
}
