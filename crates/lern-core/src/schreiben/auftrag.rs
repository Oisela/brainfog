//! The assignment of a text (`docs/format/schreiben.md`, „Auftrag“): a note with `auftrag_zu`
//! next to the text, read and written here, and where its points stand (feature 6). Whether a
//! point is met is never stored in the file: words are counted on every read, the AI's verdict
//! comes from the log.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_yaml::Value;

use super::ereignisse::{self, Ereignis, PunktStand};
use super::{count, normal, Count};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::notiz::SCHREIBEN;
use crate::notizen::{self, stand_von};
use crate::objekte;
use crate::slug::file_name;
use crate::{Id, Vault};

const AUFGABE: &str = "## Aufgabe";
const PUNKTE: &str = "## Punkte";

/// What the app edits: the task text, the points and what can be counted.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "SchreibAuftragInhalt.ts",
        rename = "SchreibAuftragInhalt"
    )
)]
pub struct AuftragInhalt {
    pub aufgabe: String,
    pub punkte: Vec<String>,
    pub woerter_min: Option<u32>,
    pub woerter_max: Option<u32>,
    /// `JJJJ-MM-TT`.
    pub faellig: Option<String>,
}

/// An assignment as read from its file. `stand` identifies the whole file, for saving it again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibAuftrag.ts", rename = "SchreibAuftrag")
)]
pub struct Auftrag {
    pub id: Id,
    pub zu: Id,
    pub titel: String,
    pub pfad: String,
    pub stand: String,
    #[serde(flatten)]
    #[cfg_attr(feature = "ts", ts(flatten))]
    pub inhalt: AuftragInhalt,
}

fn zahl(doc: &Document, key: &str) -> Option<u32> {
    doc.meta
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
}

/// The lines of the section under `kopf`, up to the next heading of level one or two.
fn abschnitt<'a>(body: &'a str, kopf: &str) -> Option<Vec<&'a str>> {
    let mut zeilen = body.lines().skip_while(|l| l.trim_end() != kopf);
    zeilen.next()?;
    Some(zeilen.take_while(|l| !ist_kopf(l)).collect())
}

fn ist_kopf(zeile: &str) -> bool {
    zeile.starts_with("# ") || zeile.starts_with("## ")
}

fn inhalt_von(doc: &Document) -> AuftragInhalt {
    let aufgabe = abschnitt(&doc.body, AUFGABE)
        .map(|z| z.join("\n").trim().to_string())
        .unwrap_or_default();
    let punkte = abschnitt(&doc.body, PUNKTE)
        .unwrap_or_default()
        .iter()
        .filter_map(|l| l.trim_start().strip_prefix("- "))
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    AuftragInhalt {
        aufgabe,
        punkte,
        woerter_min: zahl(doc, "woerter_min"),
        woerter_max: zahl(doc, "woerter_max"),
        faellig: frontmatter::text(doc, "faellig"),
    }
}

fn auftrag_von(vault: &Vault, path: &Path, roh: &str, doc: &Document) -> Option<Auftrag> {
    if doc.get_str("typ") != Some("notiz") {
        return None;
    }
    Some(Auftrag {
        id: doc.id()?,
        zu: doc.get_str("auftrag_zu")?.trim().parse().ok()?,
        titel: doc.get_str("titel").unwrap_or_default().to_string(),
        pfad: crate::notiz::relativ(vault, path),
        stand: stand_von(roh),
        inhalt: inhalt_von(doc),
    })
}

/// Every assignment of the vault with its file. Unreadable files are passed over, as in the
/// note list.
fn alle(vault: &Vault) -> Result<Vec<(PathBuf, Auftrag)>> {
    let mut dateien = Vec::new();
    objekte::collect(&vault.path("notizen"), &mut dateien)?;
    let mut out = Vec::new();
    for path in dateien {
        let Ok(roh) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(doc) = frontmatter::parse(&roh) else {
            continue;
        };
        if let Some(a) = auftrag_von(vault, &path, &roh, &doc) {
            out.push((path, a));
        }
    }
    Ok(out)
}

fn finde(vault: &Vault, text: Id) -> Result<Option<(PathBuf, Auftrag)>> {
    // One assignment per text: with several, the one with the largest (youngest) ID.
    Ok(alle(vault)?
        .into_iter()
        .filter(|(_, a)| a.zu == text)
        .max_by_key(|(_, a)| a.id))
}

/// The assignment of the text, if it has one.
pub fn lesen(vault: &Vault, text: Id) -> Result<Option<Auftrag>> {
    Ok(finde(vault, text)?.map(|(_, a)| a))
}

/// The texts that have an assignment, for „Aus einem anderen Text übernehmen“.
pub fn texte(vault: &Vault) -> Result<Vec<Id>> {
    let mut ids: Vec<Id> = alle(vault)?.into_iter().map(|(_, a)| a.zu).collect();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

fn pruefe(inhalt: &AuftragInhalt) -> Result<()> {
    let nein = |m: String| Err(Error::Rejected(m));
    if let (Some(a), Some(b)) = (inhalt.woerter_min, inhalt.woerter_max) {
        if a > b {
            return nein(format!("woerter_min {a} is above woerter_max {b}"));
        }
    }
    if let Some(f) = &inhalt.faellig {
        if NaiveDate::parse_from_str(f.trim(), "%Y-%m-%d").is_err() {
            return nein(format!("faellig {f:?} is not JJJJ-MM-TT"));
        }
    }
    for p in &inhalt.punkte {
        if p.trim().is_empty() || p.contains('\n') {
            return nein(format!("a point is one non-empty line: {p:?}"));
        }
    }
    if inhalt.aufgabe.lines().any(ist_kopf) {
        return nein("the task text holds no heading of level one or two".into());
    }
    Ok(())
}

/// `body` with the sections „Aufgabe“ and „Punkte“ set; everything else stays. An empty
/// section is left out; a missing one is appended.
fn mit_abschnitten(body: &str, inhalt: &AuftragInhalt) -> String {
    let neu = |kopf: &str| -> Option<String> {
        let rumpf = if kopf == AUFGABE {
            inhalt.aufgabe.trim().to_string()
        } else {
            inhalt
                .punkte
                .iter()
                .map(|p| format!("- {}", p.trim()))
                .collect::<Vec<_>>()
                .join("\n")
        };
        (!rumpf.is_empty()).then(|| format!("{kopf}\n\n{rumpf}\n"))
    };
    let mut teile: Vec<String> = Vec::new();
    let mut gesetzt = [false, false];
    let mut zeilen = body.lines().peekable();
    while let Some(z) = zeilen.next() {
        let welcher = [AUFGABE, PUNKTE]
            .iter()
            .position(|k| z.trim_end() == *k)
            .filter(|i| !gesetzt[*i]);
        match welcher {
            Some(i) => {
                while zeilen.peek().is_some_and(|l| !ist_kopf(l)) {
                    zeilen.next();
                }
                gesetzt[i] = true;
                teile.extend(neu([AUFGABE, PUNKTE][i]));
            }
            None => teile.push(format!("{z}\n")),
        }
    }
    for (i, kopf) in [AUFGABE, PUNKTE].iter().enumerate() {
        if !gesetzt[i] {
            teile.extend(neu(kopf));
        }
    }
    // Sections are separated by one blank line, whatever stood around them before.
    let mut out = String::new();
    for t in teile {
        if ist_kopf(&t) && !out.is_empty() && !out.ends_with("\n\n") {
            out.push('\n');
        }
        out.push_str(&t);
    }
    out
}

fn setze_felder(doc: &mut Document, inhalt: &AuftragInhalt) {
    let mut feld = |key: &str, wert: Option<Value>| match wert {
        Some(w) => doc.set(key, w),
        None => {
            doc.meta.remove(key);
        }
    };
    feld(
        "woerter_min",
        inhalt.woerter_min.map(|n| u64::from(n).into()),
    );
    feld(
        "woerter_max",
        inhalt.woerter_max.map(|n| u64::from(n).into()),
    );
    feld(
        "faellig",
        inhalt.faellig.as_ref().map(|f| f.trim().to_string().into()),
    );
}

/// A Markdown file of Dateien as the text of an assignment (NO10). Its `datei` is the file's fixed
/// ID, which survives renaming and moving, so `auftrag_zu` names it the way it names a note and the
/// assignment goes along with the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DateiText {
    pub vault: Id,
    pub datei: Id,
}

/// The file's title (its name without `.md`) and its text.
fn datei_lesen(vault: &Vault, d: DateiText) -> Result<(String, String)> {
    let text = crate::dateien::text_lesen(vault, d.vault, d.datei)?;
    let pfad = crate::dateien::dateien(vault, d.vault)?
        .into_iter()
        .find(|x| x.kennung == d.datei)
        .map(|x| x.pfad)
        .unwrap_or_default();
    let name = pfad.rsplit('/').next().unwrap_or_default();
    let titel = name.strip_suffix(".md").unwrap_or(name).to_string();
    Ok((titel, text))
}

/// Title and folder of a new assignment: next to a note, so the two travel together in Obsidian
/// and the file tree; for a file of Dateien (another folder, maybe Drive) in `notizen/`.
fn ort(vault: &Vault, text: Id, datei: Option<DateiText>) -> Result<(String, PathBuf)> {
    if let Some(d) = datei {
        return Ok((datei_lesen(vault, d)?.0, vault.path("notizen")));
    }
    let seite = notizen::lesen(vault, text)?;
    let dir = vault
        .root()
        .join(&seite.pfad)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| vault.path("notizen"));
    Ok((seite.titel, dir))
}

fn neu_anlegen(
    vault: &Vault,
    text: Id,
    datei: Option<DateiText>,
    inhalt: &AuftragInhalt,
) -> Result<Auftrag> {
    let (titel, dir) = ort(vault, text, datei)?;
    let titel = format!("Auftrag: {titel}");
    let id = Id::new();
    let mut doc = Document::new(id, "notiz", &titel);
    doc.set("auftrag_zu", text.to_string());
    setze_felder(&mut doc, inhalt);
    doc.body = mit_abschnitten("", inhalt);
    let path = dir.join(file_name(&id, &titel));
    frontmatter::write(&path, &doc)?;
    let roh = std::fs::read_to_string(&path).map_err(io(&path))?;
    auftrag_von(vault, &path, &roh, &doc)
        .ok_or_else(|| Error::InvalidObject("written assignment does not read back".into()))
}

/// Writes the assignment of `text`: a new file if it has none (`stand` then `None`), else the
/// one it has. `stand` is what [`lesen`] returned; if the file changed since, nothing is written.
/// Other frontmatter fields and other text in the file stay.
pub fn schreiben(
    vault: &Vault,
    text: Id,
    inhalt: &AuftragInhalt,
    stand: Option<&str>,
) -> Result<Auftrag> {
    schreiben_in(vault, text, None, inhalt, stand)
}

/// [`schreiben`] for a Markdown file of Dateien.
pub fn schreiben_datei(
    vault: &Vault,
    datei: DateiText,
    inhalt: &AuftragInhalt,
    stand: Option<&str>,
) -> Result<Auftrag> {
    schreiben_in(vault, datei.datei, Some(datei), inhalt, stand)
}

fn schreiben_in(
    vault: &Vault,
    text: Id,
    datei: Option<DateiText>,
    inhalt: &AuftragInhalt,
    stand: Option<&str>,
) -> Result<Auftrag> {
    pruefe(inhalt)?;
    let _guard = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    let Some((path, alt)) = finde(vault, text)? else {
        return neu_anlegen(vault, text, datei, inhalt);
    };
    if stand != Some(alt.stand.as_str()) {
        return Err(Error::Rejected(format!(
            "the assignment {} changed since it was read",
            alt.id
        )));
    }
    let roh = std::fs::read_to_string(&path).map_err(io(&path))?;
    let mut doc = frontmatter::parse(&roh).map_err(|message| Error::Frontmatter {
        path: path.clone(),
        message,
    })?;
    setze_felder(&mut doc, inhalt);
    doc.body = mit_abschnitten(&doc.body.replace("\r\n", "\n"), inhalt);
    frontmatter::write(&path, &doc)?;
    let roh = std::fs::read_to_string(&path).map_err(io(&path))?;
    auftrag_von(vault, &path, &roh, &doc)
        .ok_or_else(|| Error::InvalidObject("written assignment does not read back".into()))
}

/// „Aus einem anderen Text übernehmen“: a new assignment for `zu` with the points and the
/// countable fields of the assignment of `von`. The old one stays as it is.
pub fn uebernehmen(vault: &Vault, von: Id, zu: Id) -> Result<Auftrag> {
    uebernehmen_in(vault, von, zu, None)
}

/// [`uebernehmen`] into a Markdown file of Dateien.
pub fn uebernehmen_datei(vault: &Vault, von: Id, zu: DateiText) -> Result<Auftrag> {
    uebernehmen_in(vault, von, zu.datei, Some(zu))
}

fn uebernehmen_in(vault: &Vault, von: Id, zu: Id, datei: Option<DateiText>) -> Result<Auftrag> {
    let quelle = lesen(vault, von)?
        .ok_or_else(|| Error::Rejected(format!("the text {von} has no assignment")))?;
    let inhalt = AuftragInhalt {
        aufgabe: String::new(),
        ..quelle.inhalt
    };
    pruefe(&inhalt)?;
    let _guard = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    // Always a new file: its larger ID makes it the one that counts for `zu`.
    neu_anlegen(vault, zu, datei, &inhalt)
}

/// Where one point stands. `stand` `None`: not checked yet. `veraltet`: the verdict belongs to
/// an earlier version of the text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibPunkt.ts", rename = "SchreibPunkt")
)]
pub struct Punkt {
    pub punkt: String,
    pub stand: Option<PunktStand>,
    pub frage: Option<String>,
    pub veraltet: bool,
}

/// What the coach line and the margin show: the assignment, the word count and where every
/// point stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "SchreibAuftragStand.ts",
        rename = "SchreibAuftragStand"
    )
)]
pub struct AuftragStand {
    pub auftrag: Auftrag,
    pub woerter: Count,
    /// Counted by the app without the references, never from the AI. `None` without limits.
    pub woerter_erfuellt: Option<bool>,
    pub punkte: Vec<Punkt>,
}

/// The state of the assignment of `text`; `None` if it has none.
pub fn stand(vault: &Vault, text: Id) -> Result<Option<AuftragStand>> {
    let Some(auftrag) = lesen(vault, text)? else {
        return Ok(None);
    };
    let seite = notizen::lesen(vault, text)?;
    let ereignisse = ereignisse::alle(vault)?;
    Ok(Some(stand_aus(
        auftrag,
        &seite.text,
        &seite.stand,
        &ereignisse,
    )))
}

/// The version of a text that is no note (a file of Dateien), as `auftrag_geprueft` records it.
pub fn text_stand(text: &str) -> String {
    stand_von(text)
}

/// [`stand`] for a Markdown file of Dateien: the words are counted in the file as it is saved.
pub fn stand_datei(vault: &Vault, datei: DateiText) -> Result<Option<AuftragStand>> {
    let Some(auftrag) = lesen(vault, datei.datei)? else {
        return Ok(None);
    };
    let (_, text) = datei_lesen(vault, datei)?;
    let ereignisse = ereignisse::alle(vault)?;
    Ok(Some(stand_aus(
        auftrag,
        &text,
        &stand_von(&text),
        &ereignisse,
    )))
}

fn stand_aus(
    auftrag: Auftrag,
    text: &str,
    textstand: &str,
    ereignisse: &[Ereignis],
) -> AuftragStand {
    // Per point text: the latest verdict of this assignment that names it.
    let mut urteile: HashMap<String, (PunktStand, Option<String>, Option<&str>)> = HashMap::new();
    for e in ereignisse {
        if let Ereignis::AuftragGeprueft {
            auftrag: a,
            punkte,
            stand,
            ..
        } = e
        {
            if *a == auftrag.id {
                for p in punkte {
                    urteile.insert(
                        normal(&p.punkt),
                        (p.stand, p.frage.clone(), stand.as_deref()),
                    );
                }
            }
        }
    }
    let punkte = auftrag
        .inhalt
        .punkte
        .iter()
        .map(|p| match urteile.get(&normal(p)) {
            Some((s, frage, st)) => Punkt {
                punkt: p.clone(),
                stand: Some(*s),
                frage: frage.clone(),
                veraltet: st.is_some_and(|st| st != textstand),
            },
            None => Punkt {
                punkt: p.clone(),
                stand: None,
                frage: None,
                veraltet: false,
            },
        })
        .collect();
    let woerter = count(text);
    let (min, max) = (auftrag.inhalt.woerter_min, auftrag.inhalt.woerter_max);
    let n = woerter.without_references;
    let woerter_erfuellt = (min.is_some() || max.is_some())
        .then(|| min.is_none_or(|m| n >= m) && max.is_none_or(|m| n <= m));
    AuftragStand {
        auftrag,
        woerter,
        woerter_erfuellt,
        punkte,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schreiben::ereignisse::{eintragen, PunktUrteil};

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("tower").unwrap();
        (dir, v)
    }

    fn text(v: &Vault, titel: &str) -> Id {
        notizen::anlegen(v, titel, None, &[], &[]).unwrap().id
    }

    fn inhalt() -> AuftragInhalt {
        AuftragInhalt {
            aufgabe: "Schreiben Sie einen Text.".into(),
            punkte: vec![
                "Forschungsfrage am Anfang".into(),
                "Stärksten Einwand".into(),
            ],
            woerter_min: Some(3),
            woerter_max: Some(5),
            faellig: Some("2027-01-25".into()),
        }
    }

    #[test]
    fn the_assignment_file_is_no_note_in_the_list_and_no_link_target() {
        let (_d, v) = vault();
        let t = text(&v, "Hausübung 4");
        let a = schreiben(&v, t, &inhalt(), None).unwrap();
        let liste = notizen::liste(&v).unwrap();
        let ids: Vec<Id> = liste.notizen.iter().map(|n| n.id).collect();
        assert_eq!(ids, [t]);
        assert!(liste.kaputt.is_empty());
        let ziele = notizen::verweis_ziele(&v).unwrap();
        assert!(ziele.iter().all(|z| z.id != a.id));
        assert!(ziele.iter().any(|z| z.id == t));
        // It stays readable as a file for Claude and for its own text.
        assert_eq!(lesen(&v, t).unwrap(), Some(a));
    }

    #[test]
    fn lists_each_text_with_an_assignment_once() {
        let (_d, v) = vault();
        let a = text(&v, "Hausübung 4");
        let b = text(&v, "Ohne Auftrag");
        let c = text(&v, "Hausübung 5");
        assert!(texte(&v).unwrap().is_empty());
        schreiben(&v, a, &inhalt(), None).unwrap();
        schreiben(&v, c, &inhalt(), None).unwrap();
        // A second file for the same text (a copy from the sync) does not list it twice.
        uebernehmen(&v, a, c).unwrap();
        let t = texte(&v).unwrap();
        assert_eq!(t.len(), 2);
        assert!(t.contains(&a) && t.contains(&c) && !t.contains(&b));
    }

    #[test]
    fn writes_the_file_of_the_spec_next_to_the_text() {
        let (_d, v) = vault();
        let t = text(&v, "Hausübung 4");
        let a = schreiben(&v, t, &inhalt(), None).unwrap();
        assert_eq!(a.titel, "Auftrag: Hausübung 4");
        assert!(a.pfad.starts_with("notizen/"));
        let roh = std::fs::read_to_string(v.root().join(&a.pfad)).unwrap();
        let doc = frontmatter::parse(&roh).unwrap();
        assert_eq!(doc.get_str("auftrag_zu"), Some(t.to_string().as_str()));
        assert_eq!(doc.get_str("typ"), Some("notiz"));
        assert_eq!(zahl(&doc, "woerter_min"), Some(3));
        assert_eq!(doc.get_str("faellig"), Some("2027-01-25"));
        assert_eq!(
            doc.body,
            "## Aufgabe\n\nSchreiben Sie einen Text.\n\n## Punkte\n\n- Forschungsfrage am Anfang\n- Stärksten Einwand\n"
        );
        assert_eq!(lesen(&v, t).unwrap(), Some(a));
        // The text itself stays clean.
        assert_eq!(notizen::lesen(&v, t).unwrap().text, "");
    }

    #[test]
    fn saving_again_keeps_other_text_and_fields_and_checks_the_stand() {
        let (_d, v) = vault();
        let t = text(&v, "HÜ");
        let a = schreiben(&v, t, &inhalt(), None).unwrap();
        let pfad = v.root().join(&a.pfad);
        let roh = std::fs::read_to_string(&pfad).unwrap();
        let roh = roh.replace("---\n## Aufgabe", "eigen: ja\n---\nVorne.\n\n## Aufgabe")
            + "\n## Notiz\n\nbleibt\n";
        std::fs::write(&pfad, roh).unwrap();
        let a = lesen(&v, t).unwrap().unwrap();
        let mut neu = inhalt();
        neu.punkte = vec!["Nur einer".into()];
        neu.aufgabe.clear();
        neu.woerter_max = None;
        assert!(schreiben(&v, t, &neu, Some("alt")).is_err());
        let b = schreiben(&v, t, &neu, Some(&a.stand)).unwrap();
        assert_eq!(b.id, a.id);
        assert_eq!(b.inhalt, neu);
        let doc = frontmatter::read(&pfad).unwrap();
        assert_eq!(doc.get_str("eigen"), Some("ja"));
        assert_eq!(
            doc.body,
            "Vorne.\n\n## Punkte\n\n- Nur einer\n\n## Notiz\n\nbleibt\n"
        );
    }

    #[test]
    fn rejects_bad_content() {
        let (_d, v) = vault();
        let t = text(&v, "HÜ");
        let mut i = inhalt();
        i.woerter_min = Some(9);
        assert!(schreiben(&v, t, &i, None).is_err());
        let mut i = inhalt();
        i.faellig = Some("25.1.2027".into());
        assert!(schreiben(&v, t, &i, None).is_err());
        let mut i = inhalt();
        i.punkte.push("zwei\nZeilen".into());
        assert!(schreiben(&v, t, &i, None).is_err());
        assert_eq!(lesen(&v, t).unwrap(), None);
    }

    #[test]
    fn the_youngest_assignment_counts_and_taking_over_makes_a_new_one() {
        let (_d, v) = vault();
        let (t1, t2) = (text(&v, "Eins"), text(&v, "Zwei"));
        let a = schreiben(&v, t1, &inhalt(), None).unwrap();
        let b = uebernehmen(&v, t1, t2).unwrap();
        assert_ne!(a.id, b.id);
        assert_eq!(b.inhalt.punkte, a.inhalt.punkte);
        assert_eq!(b.inhalt.woerter_min, Some(3));
        assert_eq!(b.inhalt.aufgabe, "");
        let c = uebernehmen(&v, t1, t2).unwrap();
        assert_eq!(lesen(&v, t2).unwrap().unwrap().id, c.id.max(b.id));
        assert_eq!(lesen(&v, t1).unwrap().unwrap(), a);
        assert!(uebernehmen(&v, Id::new(), t2).is_err());
    }

    #[test]
    fn stand_counts_words_and_takes_the_latest_verdict_per_point() {
        let (_d, v) = vault();
        let t = text(&v, "HÜ");
        assert_eq!(stand(&v, t).unwrap(), None);
        let a = schreiben(&v, t, &inhalt(), None).unwrap();
        let seite = notizen::lesen(&v, t).unwrap();
        notizen::speichern(
            &v,
            t,
            "Eins zwei drei vier.\n\n## Literaturverzeichnis\n\nA B C D\n",
            &seite.stand,
        )
        .unwrap();
        let jetzt = notizen::lesen(&v, t).unwrap().stand;
        let urteil = |p: &str, s, frage: Option<&str>, stand: &str| Ereignis::AuftragGeprueft {
            notiz: t,
            auftrag: a.id,
            punkte: vec![PunktUrteil {
                punkt: p.into(),
                stand: s,
                frage: frage.map(Into::into),
            }],
            stand: Some(stand.into()),
        };
        eintragen(
            &v,
            &urteil(
                "Forschungsfrage am Anfang",
                PunktStand::Offen,
                Some("Welche?"),
                "alt",
            ),
        )
        .unwrap();
        eintragen(
            &v,
            &urteil(
                " Forschungsfrage am Anfang",
                PunktStand::Erfuellt,
                None,
                &jetzt,
            ),
        )
        .unwrap();
        eintragen(
            &v,
            &urteil(
                "Stärksten Einwand",
                PunktStand::Unklar,
                Some("Welcher?"),
                "alt",
            ),
        )
        .unwrap();
        // Another assignment's verdict does not count.
        eintragen(
            &v,
            &Ereignis::AuftragGeprueft {
                notiz: t,
                auftrag: Id::new(),
                punkte: vec![PunktUrteil {
                    punkt: "Stärksten Einwand".into(),
                    stand: PunktStand::Erfuellt,
                    frage: None,
                }],
                stand: None,
            },
        )
        .unwrap();
        let s = stand(&v, t).unwrap().unwrap();
        assert_eq!(s.woerter.without_references, 4);
        assert_eq!(s.woerter_erfuellt, Some(true));
        assert_eq!(s.punkte[0].stand, Some(PunktStand::Erfuellt));
        assert!(!s.punkte[0].veraltet);
        assert_eq!(s.punkte[1].stand, Some(PunktStand::Unklar));
        assert_eq!(s.punkte[1].frage.as_deref(), Some("Welcher?"));
        assert!(s.punkte[1].veraltet);
    }

    /// NO10: a Markdown file of Dateien has an assignment like a note, keyed by its fixed ID; it
    /// goes along when the file is renamed and moved, and an assignment of a note stays as it was.
    #[test]
    fn a_file_of_dateien_keeps_its_assignment_through_renaming_and_moving() {
        let (_d, v) = vault();
        let notiz = text(&v, "Protokoll");
        let alt = schreiben(&v, notiz, &inhalt(), None).unwrap();
        let drive = tempfile::tempdir().unwrap();
        let dv = crate::dateien::einrichten(&v, drive.path()).unwrap().id;
        let datei = crate::dateien::notiz_anlegen(&v, dv, "Essay.md").unwrap();
        crate::dateien::text_schreiben(&v, dv, datei, "", "eins zwei drei vier").unwrap();
        let d = DateiText { vault: dv, datei };
        assert_eq!(stand_datei(&v, d).unwrap(), None);

        let a = schreiben_datei(&v, d, &inhalt(), None).unwrap();
        assert_eq!(a.zu, datei);
        assert_eq!(a.titel, "Auftrag: Essay");
        assert!(a.pfad.starts_with("notizen/"), "{}", a.pfad);
        let s = stand_datei(&v, d).unwrap().unwrap();
        assert_eq!(s.woerter.without_references, 4);
        assert_eq!(s.woerter_erfuellt, Some(true));

        std::fs::create_dir(drive.path().join("Abgaben")).unwrap();
        crate::dateien::verschieben(&v, dv, datei, "Abgaben/Essay neu.md").unwrap();
        let s = stand_datei(&v, d).unwrap().unwrap();
        assert_eq!(s.auftrag.id, a.id);
        assert_eq!(s.woerter.without_references, 4);
        // Saving again goes to the same file, with the version read.
        let mut neu = inhalt();
        neu.punkte.push("Fazit".into());
        let b = schreiben_datei(&v, d, &neu, Some(&s.auftrag.stand)).unwrap();
        assert_eq!(b.id, a.id);
        // Taking the points of the note's assignment over into another file.
        let zweite = crate::dateien::notiz_anlegen(&v, dv, "Zweites.md").unwrap();
        let c = uebernehmen_datei(
            &v,
            notiz,
            DateiText {
                vault: dv,
                datei: zweite,
            },
        )
        .unwrap();
        assert_eq!(c.zu, zweite);
        assert_eq!(c.titel, "Auftrag: Zweites");
        // The note's assignment is untouched.
        assert_eq!(lesen(&v, notiz).unwrap(), Some(alt));
    }

    #[test]
    fn word_limits_each_optional() {
        let a = |min, max| Auftrag {
            id: Id::new(),
            zu: Id::new(),
            titel: String::new(),
            pfad: String::new(),
            stand: String::new(),
            inhalt: AuftragInhalt {
                woerter_min: min,
                woerter_max: max,
                punkte: vec!["Neu".into()],
                ..Default::default()
            },
        };
        let s = |min, max| stand_aus(a(min, max), "ein zwei drei", "x", &[]);
        assert_eq!(s(None, None).woerter_erfuellt, None);
        assert_eq!(s(Some(4), None).woerter_erfuellt, Some(false));
        assert_eq!(s(None, Some(3)).woerter_erfuellt, Some(true));
        assert_eq!(s(None, Some(2)).woerter_erfuellt, Some(false));
        assert_eq!(s(None, None).punkte[0].stand, None);
    }
}
