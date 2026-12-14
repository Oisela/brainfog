//! Moving topics between places and chapters, and creating new ones.
//!
//! A topic keeps its id, file and progress: the logs, nodes and exams all point to the id, and
//! the place of a topic is nothing but the lines `kapitel`, `knr` and `nr`. So a move rewrites
//! those lines and nothing else, across as many files as the numbering needs, all or none.
//!
//! Within a chapter the existing positions stay and are dealt out anew, so "2.1, 2.2, 2.3" stays
//! as it is. Only a chapter without a usable numbering (missing or equal numbers, where the title
//! decides the order) is numbered 1..n first: otherwise the new order could not be expressed.

use std::collections::BTreeSet;

use super::*;
use crate::slug::file_name;
use crate::Id;

/// Where a topic goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KapitelZiel<'a> {
    /// Into the group without a chapter.
    Ohne,
    Nummer(u32),
    /// A new chapter after the last one; the name may be empty.
    Neu(&'a str),
}

/// A topic the app just created.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ThemaAngelegt {
    pub id: String,
    pub kapitel: Option<u32>,
}

struct Eintrag {
    id: String,
    path: PathBuf,
    doc: Document,
}

impl Eintrag {
    fn kapitel(&self) -> Option<u32> {
        self.doc.meta.get("kapitel").and_then(uebersicht::ganzzahl)
    }

    fn kapitel_titel(&self) -> Option<&str> {
        self.doc
            .get_str("kapitel_titel")
            .map(str::trim)
            .filter(|t| !t.is_empty())
    }

    fn position(&self) -> Position {
        POSITION.map(|key| self.doc.meta.get(key).cloned())
    }
}

/// The lines `knr` and `nr` of a topic.
type Position = [Option<Value>; 2];

/// The topics of a subject folder in the order of the overview. Unreadable files are left out
/// and, as there, the first file with an id wins.
fn themen(fach_dir: &Path) -> Vec<Eintrag> {
    let mut gesehen = BTreeSet::new();
    let mut out: Vec<Eintrag> = md_dateien(&fach_dir.join("themen"))
        .into_iter()
        .filter_map(|path| {
            let doc = frontmatter::read(&path).ok()?;
            let id = doc.get_str("id")?.trim().to_string();
            gesehen
                .insert(id.clone())
                .then_some(Eintrag { id, path, doc })
        })
        .collect();
    let titel = |e: &Eintrag| e.doc.get_str("titel").unwrap_or_default().to_lowercase();
    out.sort_by(|a, b| {
        sortierung(&a.doc)
            .iter()
            .zip(&sortierung(&b.doc))
            .map(|(x, y)| x.total_cmp(y))
            .find(|o| o.is_ne())
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| titel(a).cmp(&titel(b)))
    });
    out
}

/// Whether the order of these topics follows from their numbers alone.
fn nummeriert(kapitel: &[&Eintrag]) -> bool {
    let schluessel: Vec<[f64; 3]> = kapitel.iter().map(|e| sortierung(&e.doc)).collect();
    schluessel.iter().all(|s| s[2].is_finite())
        && schluessel.windows(2).all(|p| {
            p[0][1..]
                .iter()
                .zip(&p[1][1..])
                .map(|(x, y)| x.total_cmp(y))
                .find(|o| o.is_ne())
                .is_some_and(|o| o.is_lt())
        })
}

/// The position after the last numbered topic, a whole number so it sorts behind `1.10` too.
fn dahinter(kapitel: &[&Eintrag]) -> Position {
    let letzte = kapitel
        .iter()
        .rev()
        .find(|e| sortierung(&e.doc)[2].is_finite());
    let nr = letzte.map_or(0.0, |e| sortierung(&e.doc)[2].floor());
    let knr = letzte.and_then(|e| e.doc.meta.get(POSITION[0]).cloned());
    [knr, Some(Value::from(nr as u64 + 1))]
}

/// Positions for `anzahl` topics of a chapter that has these topics now.
fn positionen(kapitel: &[&Eintrag], anzahl: usize) -> Vec<Position> {
    if !nummeriert(kapitel) {
        return (1..=anzahl as u64)
            .map(|nr| [None, Some(Value::from(nr))])
            .collect();
    }
    let mut out: Vec<Position> = kapitel.iter().map(|e| e.position()).collect();
    if out.len() < anzahl {
        out.push(dahinter(kapitel));
    }
    out.truncate(anzahl);
    out
}

/// The line changes that bring a topic to `neu`.
fn zur_position(e: &Eintrag, neu: &Position) -> Result<Vec<Aenderung<'static>>> {
    POSITION
        .iter()
        .zip(neu)
        .filter(|(key, wert)| e.doc.meta.get(**key) != wert.as_ref())
        .map(|(key, wert)| Ok((*key, wert.as_ref().map(wert_yaml).transpose()?)))
        .collect()
}

/// A chapter as a target: its number and the name its topics share.
struct Ziel {
    kapitel: Option<u32>,
    titel: Option<String>,
}

/// Resolves a target. `liste` is every topic of the subject.
fn aufloesen(liste: &[Eintrag], ziel: KapitelZiel<'_>) -> Ziel {
    match ziel {
        KapitelZiel::Ohne => Ziel {
            kapitel: None,
            titel: None,
        },
        KapitelZiel::Nummer(n) => Ziel {
            kapitel: Some(n),
            titel: liste
                .iter()
                .filter(|e| e.kapitel() == Some(n))
                .find_map(Eintrag::kapitel_titel)
                .map(str::to_string),
        },
        KapitelZiel::Neu(titel) => Ziel {
            kapitel: Some(
                liste
                    .iter()
                    .filter_map(Eintrag::kapitel)
                    .max()
                    .map_or(1, |n| n + 1),
            ),
            titel: Some(titel.trim().to_string()).filter(|t| !t.is_empty()),
        },
    }
}

impl Ziel {
    /// The lines naming the chapter of a topic.
    fn zeilen(&self) -> Result<Vec<Aenderung<'static>>> {
        let titel = match &self.titel {
            Some(t) => {
                let (yaml, t) = titel_yaml(t)?;
                Some((yaml, Value::String(t)))
            }
            None => None,
        };
        Ok(vec![
            (
                "kapitel",
                self.kapitel.map(|n| (n.to_string(), Value::from(n))),
            ),
            ("kapitel_titel", titel),
        ])
    }
}

/// Moves a topic before `vor`, or to the end of the target chapter without one. Every number the
/// move shifts is written in the same step, and if anything cannot be changed (say an imported
/// topic), nothing is.
pub fn verschiebe_thema(
    vault: &Vault,
    thema_id: &str,
    ziel: KapitelZiel<'_>,
    vor: Option<&str>,
) -> Result<()> {
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    let path = thema_datei(vault, thema_id)?;
    let fach_dir = path
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| invalid("topic file outside a subject"))?;
    let liste = themen(fach_dir);
    let thema = liste
        .iter()
        .find(|e| e.id == thema_id)
        .ok_or_else(|| invalid(format!("no topic with id {thema_id}")))?;
    let von = thema.kapitel();
    let ziel = aufloesen(&liste, ziel);
    let nach = ziel.kapitel;

    let im =
        |k: Option<u32>| -> Vec<&Eintrag> { liste.iter().filter(|e| e.kapitel() == k).collect() };
    let alt = im(nach);
    let mut neu: Vec<&Eintrag> = alt.iter().copied().filter(|e| e.id != thema_id).collect();
    let stelle = match vor.filter(|v| *v != thema_id) {
        Some(v) => neu
            .iter()
            .position(|e| e.id == v)
            .ok_or_else(|| invalid(format!("topic {v} is not in the target chapter")))?,
        None if vor.is_some() => {
            // Dropped onto itself: it stays where it is.
            return Ok(());
        }
        None => neu.len(),
    };
    neu.insert(stelle, thema);
    if von == nach && neu.iter().zip(&alt).all(|(a, b)| a.id == b.id) {
        return Ok(());
    }

    let mut aenderungen: Vec<(&Eintrag, Vec<Aenderung>)> = Vec::new();
    for (e, pos) in neu.iter().zip(positionen(&alt, neu.len())) {
        let mut zeilen = zur_position(e, &pos)?;
        if e.id == thema_id && von != nach {
            zeilen.extend(ziel.zeilen()?);
        }
        aenderungen.push((e, zeilen));
    }
    if von != nach {
        // The chapter left behind closes the gap, unless its order hangs on titles anyway.
        let quelle = im(von);
        if nummeriert(&quelle) {
            let bleiben: Vec<&Eintrag> = quelle
                .iter()
                .copied()
                .filter(|e| e.id != thema_id)
                .collect();
            for (e, pos) in bleiben.iter().zip(positionen(&quelle, bleiben.len())) {
                aenderungen.push((e, zur_position(e, &pos)?));
            }
        }
    }

    // All plans are checked before anything is written.
    let mut plaene = Vec::new();
    for (e, zeilen) in &aenderungen {
        plaene.extend(plane(&e.path, zeilen)?);
    }
    schreibe_alle(&plaene, write_atomic)
}

/// Creates a topic at the end of a chapter. Lessons, nodes and text come later, over the MCP.
pub fn thema_anlegen(
    vault: &Vault,
    fach_id: &str,
    titel: &str,
    ziel: KapitelZiel<'_>,
) -> Result<ThemaAngelegt> {
    let fach_dir = uebersicht::fach_verzeichnis(vault, fach_id)?
        .ok_or_else(|| invalid(format!("no subject with id {fach_id}")))?;
    let (_, titel) = titel_yaml(titel)?;
    let liste = themen(&fach_dir);
    let ziel = aufloesen(&liste, ziel);
    let kapitel = ziel.kapitel;
    let dort: Vec<&Eintrag> = liste.iter().filter(|e| e.kapitel() == kapitel).collect();
    let [knr, nr] = dahinter(&dort);

    let id = Id::new();
    let mut doc = Document::new(id, "thema", &titel);
    doc.set("fach", fach_id);
    if let Some(k) = kapitel {
        doc.set("kapitel", k);
    }
    if let Some(t) = ziel.titel {
        doc.set("kapitel_titel", titel_yaml(&t)?.1);
    }
    if let Some(knr) = knr {
        doc.set("knr", knr);
    }
    if let Some(nr) = nr {
        doc.set("nr", nr);
    }
    if let Some(f) = crate::felder::thema_pruefen(vault, &doc, &doc.render()).pop() {
        return Err(Error::Rejected(f.satz));
    }
    frontmatter::write(&fach_dir.join("themen").join(file_name(&id, &titel)), &doc)?;
    Ok(ThemaAngelegt {
        id: id.to_string(),
        kapitel,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct F {
        _dir: tempfile::TempDir,
        vault: Vault,
    }

    impl F {
        fn neu() -> F {
            let dir = tempfile::tempdir().unwrap();
            let vault = Vault::init(dir.path()).unwrap();
            let f = F { _dir: dir, vault };
            f.datei(
                "F1-e4/fach.md",
                "---\nid: F1\ntyp: fach\nschema: 1\ntitel: E4\n---\n",
            );
            f
        }

        fn datei(&self, rel: &str, text: &str) -> PathBuf {
            let p = self.vault.path("faecher").join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, text).unwrap();
            p
        }

        /// `extra` holds the frontmatter lines of the position.
        fn thema(&self, id: &str, extra: &str) -> PathBuf {
            self.datei(
                &format!("F1-e4/themen/{id}-x.md"),
                &format!("---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {id}\nfach: F1\n{extra}---\nText von {id}\n"),
            )
        }

        fn reihe(&self) -> Vec<String> {
            uebersicht::themen_des_fachs(&self.vault, "F1")
                .unwrap()
                .unwrap()
                .into_iter()
                .map(|t| match (t.kapitel, t.nr) {
                    (Some(k), Some(n)) => format!("{}={k}.{n}", t.id),
                    (Some(k), None) => format!("{}={k}", t.id),
                    (None, Some(n)) => format!("{}=-.{n}", t.id),
                    (None, None) => t.id,
                })
                .collect()
        }
    }

    fn drei(f: &F) {
        f.thema("A", "kapitel: 1\nkapitel_titel: Gitter\nnr: 1\n");
        f.thema("B", "kapitel: 1\nkapitel_titel: Gitter\nnr: 2\n");
        f.thema("C", "kapitel: 1\nkapitel_titel: Gitter\nnr: 3\n");
    }

    #[test]
    fn within_a_chapter_the_numbers_stay_and_the_topics_change_places() {
        let f = F::neu();
        drei(&f);
        verschiebe_thema(&f.vault, "C", KapitelZiel::Nummer(1), Some("A")).unwrap();
        assert_eq!(f.reihe(), ["C=1.1", "A=1.2", "B=1.3"]);
        verschiebe_thema(&f.vault, "C", KapitelZiel::Nummer(1), None).unwrap();
        assert_eq!(f.reihe(), ["A=1.1", "B=1.2", "C=1.3"]);
    }

    #[test]
    fn only_the_position_lines_change() {
        let f = F::neu();
        let a = f.thema("A", "kapitel: 1\nnr: 1 # erstes\nquellen: [x]\n");
        f.thema("B", "kapitel: 1\nnr: 2\n");
        verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(1), None).unwrap();
        assert_eq!(
            std::fs::read_to_string(&a).unwrap(),
            "---\nid: A\ntyp: thema\nschema: 1\ntitel: A\nfach: F1\nkapitel: 1\nnr: 2\nquellen: [x]\n---\nText von A\n"
        );
    }

    #[test]
    fn a_move_to_another_chapter_keeps_id_file_and_text_and_closes_the_gap() {
        let f = F::neu();
        drei(&f);
        let d = f.thema("D", "kapitel: 2\nkapitel_titel: Bindung\nnr: 1\n");
        let e = f.thema("E", "kapitel: 2\nkapitel_titel: Bindung\nnr: 2\n");
        let a_pfad = f.vault.path("faecher/F1-e4/themen/A-x.md");

        verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(2), Some("E")).unwrap();
        assert_eq!(f.reihe(), ["B=1.1", "C=1.2", "D=2.1", "A=2.2", "E=2.3"]);
        let a = frontmatter::read(&a_pfad).unwrap();
        assert_eq!(a.get_str("id"), Some("A"));
        assert_eq!(a.get_str("kapitel_titel"), Some("Bindung"));
        assert_eq!(a.body, "Text von A\n");
        assert_eq!(
            frontmatter::read(&d).unwrap().meta.get("nr"),
            Some(&Value::from(1))
        );
        assert!(std::fs::read_to_string(&e).unwrap().contains("nr: 3\n"));
    }

    #[test]
    fn the_end_of_a_chapter_is_after_its_last_number() {
        let f = F::neu();
        f.thema("A", "kapitel: 1\nnr: 1\n");
        f.thema("B", "kapitel: 2\nnr: '1.10'\n");
        verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(2), None).unwrap();
        assert_eq!(f.reihe(), ["B=2.1.10", "A=2.2"]);
    }

    #[test]
    fn a_new_chapter_gets_the_next_number_and_its_name() {
        let f = F::neu();
        drei(&f);
        verschiebe_thema(&f.vault, "B", KapitelZiel::Neu(" Neues: Kapitel "), None).unwrap();
        assert_eq!(f.reihe(), ["A=1.1", "C=1.2", "B=2.1"]);
        let b = frontmatter::read(&f.vault.path("faecher/F1-e4/themen/B-x.md")).unwrap();
        assert_eq!(b.get_str("kapitel_titel"), Some("Neues: Kapitel"));
        verschiebe_thema(&f.vault, "A", KapitelZiel::Neu(""), None).unwrap();
        let a = frontmatter::read(&f.vault.path("faecher/F1-e4/themen/A-x.md")).unwrap();
        assert_eq!(a.get_str("kapitel_titel"), None);
        assert_eq!(f.reihe(), ["C=1.1", "B=2.1", "A=3.1"]);
    }

    #[test]
    fn topics_leave_a_chapter_for_the_group_without_one() {
        let f = F::neu();
        drei(&f);
        f.thema("X", "nr: 1\n");
        verschiebe_thema(&f.vault, "A", KapitelZiel::Ohne, None).unwrap();
        assert_eq!(f.reihe(), ["B=1.1", "C=1.2", "X=-.1", "A=-.2"]);
        let a = std::fs::read_to_string(f.vault.path("faecher/F1-e4/themen/A-x.md")).unwrap();
        assert!(!a.contains("kapitel"), "{a}");
    }

    #[test]
    fn a_chapter_ordered_by_title_gets_numbers_when_it_has_to_change() {
        let f = F::neu();
        f.thema("A", "kapitel: 1\n");
        f.thema("B", "kapitel: 1\n");
        f.thema("C", "kapitel: 1\nknr: 3\nnr: 1\n");
        verschiebe_thema(&f.vault, "B", KapitelZiel::Nummer(1), Some("C")).unwrap();
        assert_eq!(f.reihe(), ["B=1.1", "C=1.2", "A=1.3"]);
        let c = std::fs::read_to_string(f.vault.path("faecher/F1-e4/themen/C-x.md")).unwrap();
        assert!(!c.contains("knr"), "{c}");
    }

    #[test]
    fn a_chapter_ordered_by_title_is_left_alone_when_a_topic_leaves_it() {
        let f = F::neu();
        f.thema("A", "kapitel: 1\n");
        let b = f.thema("B", "kapitel: 1\n");
        f.thema("C", "kapitel: 2\nnr: 1\n");
        let vorher = std::fs::read_to_string(&b).unwrap();
        verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(2), None).unwrap();
        assert_eq!(std::fs::read_to_string(&b).unwrap(), vorher);
    }

    #[test]
    fn nothing_is_written_for_a_move_that_changes_nothing() {
        let f = F::neu();
        drei(&f);
        let vorher = f.reihe();
        verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(1), Some("B")).unwrap();
        verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(1), Some("A")).unwrap();
        verschiebe_thema(&f.vault, "C", KapitelZiel::Nummer(1), None).unwrap();
        assert_eq!(f.reihe(), vorher);
    }

    #[test]
    fn a_move_touching_an_imported_topic_changes_nothing_at_all() {
        let f = F::neu();
        drei(&f);
        let imp = f.thema("I", "kapitel: 1\nnr: 4\nherkunft: lernzentrale\n");
        let vorher = std::fs::read_to_string(&imp).unwrap();
        let reihe = f.reihe();
        // I would have to shift, and is refused before A, B and C are written.
        let e = verschiebe_thema(&f.vault, "I", KapitelZiel::Nummer(1), Some("A")).unwrap_err();
        assert!(e.to_string().contains("read-only in the app"), "{e}");
        assert!(verschiebe_thema(&f.vault, "C", KapitelZiel::Nummer(1), None).is_err());
        assert_eq!(f.reihe(), reihe);
        assert_eq!(std::fs::read_to_string(&imp).unwrap(), vorher);
    }

    #[test]
    fn unknown_topics_and_targets_are_refused() {
        let f = F::neu();
        drei(&f);
        f.thema("D", "kapitel: 2\nnr: 1\n");
        assert!(verschiebe_thema(&f.vault, "Z", KapitelZiel::Nummer(1), None).is_err());
        assert!(verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(1), Some("D")).is_err());
        assert!(verschiebe_thema(&f.vault, "A", KapitelZiel::Nummer(1), Some("Z")).is_err());
    }

    #[test]
    fn a_new_topic_lands_at_the_end_of_its_chapter_with_a_valid_file() {
        let f = F::neu();
        drei(&f);
        let t =
            thema_anlegen(&f.vault, "F1", " Bragg: Bedingung ", KapitelZiel::Nummer(1)).unwrap();
        assert_eq!(t.kapitel, Some(1));
        assert_eq!(f.reihe()[3], format!("{}=1.4", t.id));
        let p = thema_datei(&f.vault, &t.id).unwrap();
        assert!(p
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(&format!("{}-bragg", t.id)));
        let d = frontmatter::read(&p).unwrap();
        assert_eq!(d.get_str("typ"), Some("thema"));
        assert_eq!(d.get_str("fach"), Some("F1"));
        assert_eq!(d.get_str("titel"), Some("Bragg: Bedingung"));
        assert_eq!(d.get_str("kapitel_titel"), Some("Gitter"));
    }

    #[test]
    fn a_subject_without_topics_gets_its_first_one() {
        let f = F::neu();
        let t = thema_anlegen(&f.vault, "F1", "Einstieg", KapitelZiel::Ohne).unwrap();
        assert_eq!(t.kapitel, None);
        assert_eq!(f.reihe(), [format!("{}=-.1", t.id)]);
        let n = thema_anlegen(&f.vault, "F1", "Neu", KapitelZiel::Neu("Teil eins")).unwrap();
        assert_eq!(n.kapitel, Some(1));
    }

    #[test]
    fn a_new_topic_needs_a_name_and_a_subject() {
        let f = F::neu();
        assert!(thema_anlegen(&f.vault, "F1", "  ", KapitelZiel::Ohne).is_err());
        assert!(thema_anlegen(&f.vault, "F1", "a\nb", KapitelZiel::Ohne).is_err());
        assert!(thema_anlegen(&f.vault, "F9", "x", KapitelZiel::Ohne).is_err());
    }
}
