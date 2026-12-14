//! The note of a topic: one `notiz` object per `thema`, which the app shows next to the
//! topic and lets the learner write into.
//!
//! The note of topic `T` is the `notiz` in `notizen/` whose `themen` is exactly `[T]`. Notes
//! about several topics are free notes and are never touched here. If there are several
//! single-topic notes (e.g. after a sync of two devices), the oldest ID wins, so every device
//! picks the same one.
//!
//! A note whose frontmatter holds merge conflict markers (`<<<<<<<` after a sync) cannot be
//! read. If it names the topic it still counts: next to a readable note it is one of the
//! `weitere` and listed in `konflikte`; without one, reading and writing fail with
//! [`Error::NotizKonflikt`], so the app neither shows an empty note nor creates a second one
//! while the old text sits unseen in the conflicted file.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_yaml::Value;

use crate::error::{Error, Result};
use crate::frontmatter::{self, Document};
use crate::notizen;
use crate::objekte;
use crate::slug::file_name;
use crate::{Id, Vault};

/// The note of one topic as read from the vault.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThemaNotiz {
    pub id: Id,
    /// Relative to the vault root, with `/`.
    pub pfad: String,
    /// The Markdown body below the frontmatter.
    pub text: String,
    /// Identifies `text`; [`notiz_schreiben`] needs it back (as `notizen::speichern` does).
    pub stand: String,
    /// Further notes with `themen: [T]` that are not shown (e.g. one from each of two
    /// devices that were offline); the app can point them out.
    pub weitere: usize,
    /// Notes among `weitere` that have conflict markers and could not be read (relative
    /// paths with `/`); the app can ask to resolve them.
    pub konflikte: Vec<String>,
}

/// What writing the note of a topic did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotizGeschrieben {
    /// The text is in the file. `None`: empty text on a topic without a note wrote nothing.
    Ok(Option<ThemaNotiz>),
    /// Nothing was written: the note holds another text than the one `stand` belongs to (a
    /// sync, Obsidian, the bridge), so neither side is lost.
    Geaendert { text: String, stand: String },
}

/// The `stand` of a topic without a note: its text is empty.
pub fn stand_ohne_notiz() -> String {
    notizen::stand_von("")
}

/// Serializes "find, else create" within this process. The app saves while typing, so two
/// writes for a topic without a note can overlap; unguarded, both would create a file and
/// the text of one would end up in an orphaned note.
pub(crate) static SCHREIBEN: Mutex<()> = Mutex::new(());

/// Holds both the in-process mutex and the cross-process vault lock file for notes.
/// Field order matters: `_datei` drops (unlocks flock) before `_mutex` releases.
pub(crate) struct NotizSperre {
    _datei: crate::bruecke::SchreibSperre,
    _mutex: std::sync::MutexGuard<'static, ()>,
}

/// Serializes note writes across threads in this process and across processes (app + `lern-mcp`).
pub(crate) fn sperre(vault: &Vault) -> Result<NotizSperre> {
    let mutex = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    let pfad = vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join("notizen.lock");
    let datei = crate::bruecke::sperre_an(&pfad, crate::bruecke::SPERRE_WARTEN)?;
    Ok(NotizSperre {
        _datei: datei,
        _mutex: mutex,
    })
}

/// The note of `thema`, or `None` if it has none yet. Fails if there is no such topic.
pub fn notiz_lesen(vault: &Vault, thema: Id) -> Result<Option<ThemaNotiz>> {
    thema_titel(vault, thema)?;
    Ok(finde(vault, thema)?.map(|g| zu_notiz(vault, g)))
}

/// Replaces the text of the note of `thema`, creating the note on first write.
///
/// `stand` is what [`notiz_lesen`] or the last write returned ([`stand_ohne_notiz`] for a
/// topic without a note): if the note holds another text by now, nothing is written and the
/// answer carries that text, exactly like `notizen::speichern` for a page. Without this check
/// an editor still open after a sync merged a change from another device would write its old
/// text back, and the next sync would spread that.
///
/// Only the body changes; the frontmatter (including fields written by hand) stays. Line
/// endings become LF (FORMAT.md, rule 10). Empty text on a topic without a note writes
/// nothing (`Ok(None)`); a note is never deleted here, emptying it keeps the file.
pub fn notiz_schreiben(
    vault: &Vault,
    thema: Id,
    text: &str,
    stand: &str,
) -> Result<NotizGeschrieben> {
    let (titel, fach) = thema_titel(vault, thema)?;
    let text = text.replace("\r\n", "\n");
    // Writes are atomic, so a panic in another write leaves nothing half-done; a poisoned
    // lock is safe to take over.
    let _guard = sperre(vault)?;
    let mut gefunden = match finde(vault, thema)? {
        Some(g) => g,
        None if text.trim().is_empty() => return Ok(NotizGeschrieben::Ok(None)),
        // Nothing to compare the text with, but the note may be gone since `stand` (deleted
        // on another device): that is a change as well.
        None if stand != stand_ohne_notiz() => {
            return Ok(NotizGeschrieben::Geaendert {
                text: String::new(),
                stand: stand_ohne_notiz(),
            })
        }
        None => {
            // Built completely and written once: a crash between two writes would leave a
            // note without `themen`, and the next save would create yet another one.
            let id = Id::new();
            let titel = format!("Notiz: {titel}");
            let mut doc = Document::new(id, "notiz", &titel);
            if let Some(fach) = fach {
                doc.set("fach", fach);
            }
            doc.set("themen", Value::Sequence(vec![thema.to_string().into()]));
            Gefunden {
                path: vault.path("notizen").join(file_name(&id, &titel)),
                doc,
                weitere: 0,
                konflikte: Vec::new(),
            }
        }
    };
    let text = notizen::text_zum_speichern(vault, &gefunden.doc, &text)?;
    let jetzt = notizen::stand_von(&gefunden.doc.body);
    let alt = gefunden.doc.body.replace("\r\n", "\n");
    // The same text as in the file is no conflict, whatever state the caller had.
    if jetzt != stand && alt != text {
        return Ok(NotizGeschrieben::Geaendert {
            text: alt,
            stand: jetzt,
        });
    }
    let knoten = notizen::neue_knoten(vault, &gefunden.doc, &text)?;
    if !knoten.is_empty() {
        let alle = notizen::knoten_mit(&gefunden.doc, &knoten);
        gefunden.doc.set("knoten", alle);
    }
    gefunden.doc.body = text;
    frontmatter::write(&gefunden.path, &gefunden.doc)?;
    Ok(NotizGeschrieben::Ok(Some(zu_notiz(vault, gefunden))))
}

/// Title and subject of the topic; an error if `id` is not a topic.
fn thema_titel(vault: &Vault, id: Id) -> Result<(String, Option<String>)> {
    let objekt = objekte::find(vault, id)?
        .filter(|o| o.doc.get_str("typ") == Some("thema"))
        .ok_or_else(|| Error::InvalidObject(format!("no thema with id {id}")))?;
    let fach = objekt.doc.get_str("fach").map(str::to_string);
    Ok((objekt.titel().to_string(), fach))
}

struct Gefunden {
    path: PathBuf,
    doc: Document,
    weitere: usize,
    konflikte: Vec<PathBuf>,
}

/// Whether a line of `text` opens a merge conflict (as `sync` checks it).
pub(crate) fn hat_konfliktmarken(text: &str) -> bool {
    text.lines()
        .any(|l| l.starts_with("<<<<<<< ") || l == "<<<<<<<")
}

/// Relative to the vault root, with `/`.
pub(crate) fn relativ(vault: &Vault, path: &Path) -> String {
    path.strip_prefix(vault.root())
        .unwrap_or(path)
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// The topic's note: single-topic notes for `thema`, oldest ID first. Entries are compared
/// as IDs, so a ULID written in lower case still matches. Unreadable files are skipped like
/// in `objekte::list`, one broken note must not block every other topic, except files with
/// conflict markers that name the topic (see the module docs).
fn finde(vault: &Vault, thema: Id) -> Result<Option<Gefunden>> {
    let mut dateien = Vec::new();
    objekte::collect(&vault.path("notizen"), &mut dateien)?;
    let gesucht = thema.to_string().to_ascii_uppercase();
    let mut konflikte = Vec::new();
    let mut treffer: Vec<(Id, PathBuf, Document)> = dateien
        .into_iter()
        .filter_map(|path| {
            let doc = match frontmatter::read(&path) {
                Ok(doc) => doc,
                Err(_) => {
                    let roh = std::fs::read(&path).ok()?;
                    let roh = String::from_utf8_lossy(&roh);
                    if hat_konfliktmarken(&roh) && roh.to_ascii_uppercase().contains(&gesucht) {
                        konflikte.push(path);
                    }
                    return None;
                }
            };
            let id = doc.id()?;
            let themen = doc.meta.get("themen")?.as_sequence()?;
            let nur_dieses = themen.len() == 1
                && themen[0].as_str().and_then(|s| s.trim().parse::<Id>().ok()) == Some(thema);
            let seite = doc.meta.get("seite").and_then(Value::as_bool) == Some(true);
            (doc.get_str("typ") == Some("notiz") && nur_dieses && !seite).then_some((id, path, doc))
        })
        .collect();
    treffer.sort_by_key(|(id, _, _)| *id);
    konflikte.sort();
    if treffer.is_empty() && !konflikte.is_empty() {
        return Err(Error::NotizKonflikt(
            konflikte.iter().map(|p| relativ(vault, p)).collect(),
        ));
    }
    let weitere = treffer.len().saturating_sub(1) + konflikte.len();
    Ok(treffer.into_iter().next().map(|(_, path, doc)| Gefunden {
        path,
        doc,
        weitere,
        konflikte,
    }))
}

fn zu_notiz(vault: &Vault, g: Gefunden) -> ThemaNotiz {
    ThemaNotiz {
        // `finde` and `create` only hand over documents with a valid ID.
        id: g.doc.id().unwrap_or_default(),
        pfad: relativ(vault, &g.path),
        stand: notizen::stand_von(&g.doc.body),
        text: g.doc.body,
        weitere: g.weitere,
        konflikte: g.konflikte.iter().map(|p| relativ(vault, p)).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::objekte::Typ;
    use std::fs;

    fn vault() -> (tempfile::TempDir, Vault, Id, Id) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Mechanik", None).unwrap();
        let fid = fach.id().unwrap();
        let t1 = objekte::create(&v, Typ::Thema, "Federn", Some(fid)).unwrap();
        let t2 = objekte::create(&v, Typ::Thema, "Pendel", Some(fid)).unwrap();
        (dir, v, t1.id().unwrap(), t2.id().unwrap())
    }

    /// Writes from the state just read, as the app does; a conflict here is a test bug.
    fn schreibe(v: &Vault, thema: Id, text: &str) -> Result<Option<ThemaNotiz>> {
        let stand = notiz_lesen(v, thema)?.map_or_else(stand_ohne_notiz, |n| n.stand);
        match notiz_schreiben(v, thema, text, &stand)? {
            NotizGeschrieben::Ok(n) => Ok(n),
            andere => panic!("unexpected conflict: {andere:?}"),
        }
    }

    #[test]
    fn first_write_creates_one_note_per_topic() {
        let (_dir, v, t1, t2) = vault();
        assert_eq!(notiz_lesen(&v, t1).unwrap(), None);

        let neu = schreibe(&v, t1, "Federkonstante: $k$\n").unwrap().unwrap();
        assert!(neu.pfad.starts_with("notizen/"), "{}", neu.pfad);
        let doc = frontmatter::read(&v.root().join(&neu.pfad)).unwrap();
        assert_eq!(doc.get_str("typ"), Some("notiz"));
        assert_eq!(doc.get_str("titel"), Some("Notiz: Federn"));
        assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
        let themen = doc.meta.get("themen").unwrap().as_sequence().unwrap();
        assert_eq!(themen.len(), 1);
        assert_eq!(themen[0].as_str(), Some(t1.to_string().as_str()));
        assert!(doc.get_str("fach").is_some());

        // the second write updates the same file
        let zwei = schreibe(&v, t1, "neu").unwrap().unwrap();
        assert_eq!(zwei.id, neu.id);
        assert_eq!(zwei.pfad, neu.pfad);
        assert_eq!(notiz_lesen(&v, t1).unwrap().unwrap().text, "neu");
        assert_eq!(fs::read_dir(v.path("notizen")).unwrap().count(), 2); // + .gitkeep

        // the other topic has its own note
        assert_eq!(notiz_lesen(&v, t2).unwrap(), None);
        schreibe(&v, t2, "Pendel").unwrap();
        assert_eq!(notiz_lesen(&v, t2).unwrap().unwrap().text, "Pendel");
        assert_eq!(notiz_lesen(&v, t1).unwrap().unwrap().text, "neu");
    }

    #[test]
    fn a_change_since_reading_is_not_overwritten() {
        let (_dir, v, t1, _) = vault();
        let n = schreibe(&v, t1, "mein Stand\n").unwrap().unwrap();
        assert_eq!(n.stand, notiz_lesen(&v, t1).unwrap().unwrap().stand);
        // A sync brings a change from another device while the editor still has `n.stand`.
        let datei = v.root().join(&n.pfad);
        let mut doc = frontmatter::read(&datei).unwrap();
        doc.body = "vom anderen Gerät\n".into();
        frontmatter::write(&datei, &doc).unwrap();
        let fremd = notiz_lesen(&v, t1).unwrap().unwrap().stand;

        let r = notiz_schreiben(&v, t1, "mein Stand, weiter\n", &n.stand).unwrap();
        assert_eq!(
            r,
            NotizGeschrieben::Geaendert {
                text: "vom anderen Gerät\n".into(),
                stand: fremd.clone(),
            }
        );
        assert_eq!(
            frontmatter::read(&datei).unwrap().body,
            "vom anderen Gerät\n"
        );

        // The text that is already there is no conflict, whatever the state.
        let gleich = notiz_schreiben(&v, t1, "vom anderen Gerät\n", &n.stand).unwrap();
        assert!(
            matches!(gleich, NotizGeschrieben::Ok(Some(_))),
            "{gleich:?}"
        );

        // With the new state the write goes through, and returns the next state.
        let NotizGeschrieben::Ok(Some(neu)) = notiz_schreiben(&v, t1, "beides\n", &fremd).unwrap()
        else {
            panic!("expected a write");
        };
        assert_eq!(frontmatter::read(&datei).unwrap().body, "beides\n");
        assert_eq!(neu.stand, notiz_lesen(&v, t1).unwrap().unwrap().stand);
        assert_ne!(neu.stand, fremd);
    }

    #[test]
    fn a_note_that_came_or_went_since_reading_is_a_change_too() {
        let (_dir, v, t1, _) = vault();
        // Created on another device while this one still saw no note.
        let n = schreibe(&v, t1, "von dort\n").unwrap().unwrap();
        let r = notiz_schreiben(&v, t1, "von hier\n", &stand_ohne_notiz()).unwrap();
        assert_eq!(
            r,
            NotizGeschrieben::Geaendert {
                text: "von dort\n".into(),
                stand: n.stand.clone(),
            }
        );
        // Deleted there while this one had its text: nothing is created behind the learner's back.
        fs::remove_file(v.root().join(&n.pfad)).unwrap();
        let r = notiz_schreiben(&v, t1, "von hier\n", &n.stand).unwrap();
        assert_eq!(
            r,
            NotizGeschrieben::Geaendert {
                text: String::new(),
                stand: stand_ohne_notiz(),
            }
        );
        assert_eq!(notiz_lesen(&v, t1).unwrap(), None);
    }

    #[test]
    fn text_roundtrips_with_lf_and_frontmatter_stays() {
        let (_dir, v, t1, _) = vault();
        let n = schreibe(&v, t1, "a").unwrap().unwrap();
        let datei = v.root().join(&n.pfad);
        // a hand-added field must survive the next write
        let mut doc = frontmatter::read(&datei).unwrap();
        doc.set("obsidian_tag", "x");
        frontmatter::write(&datei, &doc).unwrap();

        let text = "# Überschrift\r\n\r\n- Punkt mit $\\omega$\r\n---\r\nEnde";
        schreibe(&v, t1, text).unwrap();
        let gelesen = notiz_lesen(&v, t1).unwrap().unwrap();
        assert_eq!(gelesen.text, text.replace("\r\n", "\n"));
        let roh = fs::read_to_string(&datei).unwrap();
        assert!(!roh.contains('\r'));
        assert_eq!(
            frontmatter::read(&datei).unwrap().get_str("obsidian_tag"),
            Some("x")
        );
    }

    #[test]
    fn empty_text_creates_nothing_and_never_deletes() {
        let (_dir, v, t1, _) = vault();
        assert_eq!(schreibe(&v, t1, "  \n").unwrap(), None);
        assert_eq!(fs::read_dir(v.path("notizen")).unwrap().count(), 1);
        let n = schreibe(&v, t1, "x").unwrap().unwrap();
        let leer = schreibe(&v, t1, "").unwrap().unwrap();
        assert_eq!(leer.pfad, n.pfad);
        assert_eq!(leer.text, "");
        assert!(v.root().join(&n.pfad).is_file());
    }

    #[test]
    fn unknown_or_wrong_ids_are_errors() {
        let (_dir, v, t1, _) = vault();
        let fremd = Id::new();
        assert!(notiz_lesen(&v, fremd).is_err());
        assert!(schreibe(&v, fremd, "x").is_err());
        // a fach is not a topic
        let fach = frontmatter::read(&objekte::find(&v, t1).unwrap().unwrap().path)
            .unwrap()
            .get_str("fach")
            .unwrap()
            .parse::<Id>()
            .unwrap();
        let err = schreibe(&v, fach, "x").unwrap_err().to_string();
        assert!(err.contains("no thema"), "{err}");
        assert_eq!(fs::read_dir(v.path("notizen")).unwrap().count(), 1);
    }

    #[test]
    fn a_new_note_is_complete_after_one_write() {
        let (_dir, v, t1, _) = vault();
        let n = schreibe(&v, t1, "x").unwrap().unwrap();
        assert_eq!(n.weitere, 0);
        let doc = frontmatter::read(&v.root().join(&n.pfad)).unwrap();
        assert_eq!(doc.get_str("typ"), Some("notiz"));
        assert_eq!(doc.id(), Some(n.id));
        assert!(doc.get_str("fach").is_some());
        assert!(doc.meta.get("themen").is_some());
        assert!(
            n.pfad.starts_with(&format!("notizen/{}-", n.id)),
            "{}",
            n.pfad
        );
    }

    #[test]
    fn concurrent_first_writes_create_only_one_note() {
        let (_dir, v, t1, _) = vault();
        let threads: Vec<_> = (0..8)
            .map(|i| {
                let v = v.clone();
                // All start from "no note": one creates it, the others meet its text.
                std::thread::spawn(move || {
                    notiz_schreiben(&v, t1, &format!("Text {i}"), &stand_ohne_notiz())
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap().unwrap();
        }
        // .gitkeep plus exactly one note
        assert_eq!(fs::read_dir(v.path("notizen")).unwrap().count(), 2);
        let n = notiz_lesen(&v, t1).unwrap().unwrap();
        assert_eq!(n.weitere, 0);
        assert!(n.text.starts_with("Text "));
    }

    #[test]
    fn lower_case_topic_ids_still_match() {
        let (_dir, v, t1, _) = vault();
        let hand = objekte::create(&v, Typ::Notiz, "Von Hand", None).unwrap();
        let mut doc = hand.doc.clone();
        doc.set(
            "themen",
            Value::Sequence(vec![t1.to_string().to_lowercase().into()]),
        );
        doc.body = "klein".into();
        frontmatter::write(&hand.path, &doc).unwrap();
        assert_eq!(notiz_lesen(&v, t1).unwrap().unwrap().text, "klein");
        schreibe(&v, t1, "neu").unwrap();
        assert_eq!(fs::read_dir(v.path("notizen")).unwrap().count(), 2);
        assert_eq!(frontmatter::read(&hand.path).unwrap().body, "neu");
    }

    /// A single-topic note whose frontmatter got conflict markers from a sync.
    fn konflikt_notiz(v: &Vault, thema: Id, name: &str) -> String {
        let id = Id::new();
        let text = format!(
            "---\nid: {id}\ntyp: notiz\nschema: 1\n<<<<<<< HEAD\ntitel: Notiz A\n=======\ntitel: Notiz B\n>>>>>>> origin/main\nthemen: [{thema}]\n---\nAlter Text\n"
        );
        fs::write(v.path("notizen").join(name), text).unwrap();
        format!("notizen/{name}")
    }

    #[test]
    fn a_conflicted_note_alone_blocks_instead_of_hiding_its_text() {
        let (_dir, v, t1, t2) = vault();
        let pfad = konflikt_notiz(&v, t1, "konflikt.md");
        for err in [
            notiz_lesen(&v, t1).unwrap_err(),
            notiz_schreiben(&v, t1, "neu", &stand_ohne_notiz()).unwrap_err(),
        ] {
            match err {
                Error::NotizKonflikt(p) => assert_eq!(p, [pfad.as_str()]),
                other => panic!("unexpected error: {other}"),
            }
        }
        // No second note was created; the other topic is not affected.
        assert_eq!(fs::read_dir(v.path("notizen")).unwrap().count(), 2);
        assert_eq!(notiz_lesen(&v, t2).unwrap(), None);
        schreibe(&v, t2, "Pendel").unwrap();
    }

    #[test]
    fn a_conflicted_note_next_to_a_readable_one_is_counted_and_named() {
        let (_dir, v, t1, _) = vault();
        let n = schreibe(&v, t1, "eins").unwrap().unwrap();
        assert!(n.konflikte.is_empty());
        let pfad = konflikt_notiz(&v, t1, "konflikt.md");
        let gelesen = notiz_lesen(&v, t1).unwrap().unwrap();
        assert_eq!(gelesen.id, n.id);
        assert_eq!(gelesen.weitere, 1);
        assert_eq!(gelesen.konflikte, [pfad.as_str()]);
        let geschrieben = schreibe(&v, t1, "zwei").unwrap().unwrap();
        assert_eq!(geschrieben.konflikte, [pfad]);
        assert_eq!(geschrieben.text, "zwei");
    }

    #[test]
    fn free_notes_are_left_alone_and_the_oldest_single_note_wins() {
        let (_dir, v, t1, t2) = vault();
        // a free note about both topics
        let frei = objekte::create(&v, Typ::Notiz, "Vergleich", None).unwrap();
        let mut doc = frei.doc.clone();
        doc.set(
            "themen",
            Value::Sequence(vec![t1.to_string().into(), t2.to_string().into()]),
        );
        doc.body = "frei\n".into();
        frontmatter::write(&frei.path, &doc).unwrap();
        // a broken file does not get in the way
        fs::write(v.path("notizen").join("kaputt.md"), "---\nthemen: [\n").unwrap();

        assert_eq!(notiz_lesen(&v, t1).unwrap(), None);
        let erste = schreibe(&v, t1, "eins").unwrap().unwrap();
        assert_eq!(frontmatter::read(&frei.path).unwrap().body, "frei\n");

        // a second single-topic note (e.g. from another device): the older one is used.
        // ULIDs only order by time across milliseconds, so the second one must be later.
        std::thread::sleep(std::time::Duration::from_millis(3));
        let zweite = objekte::create(&v, Typ::Notiz, "Doppelt", None).unwrap();
        let mut doc = zweite.doc.clone();
        doc.set("themen", Value::Sequence(vec![t1.to_string().into()]));
        doc.body = "zwei".into();
        frontmatter::write(&zweite.path, &doc).unwrap();
        let gelesen = notiz_lesen(&v, t1).unwrap().unwrap();
        assert_eq!(gelesen.id, erste.id);
        assert_eq!(gelesen.weitere, 1, "the hidden second note is counted");
        schreibe(&v, t1, "drei").unwrap();
        assert_eq!(frontmatter::read(&zweite.path).unwrap().body, "zwei");
    }
}
