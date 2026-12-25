//! Node proposals: the way from `eingang/knoten/` to `knoten/`, and the only code that writes
//! there (`docs/format/eingang.md`).
//!
//! The learner decides, nothing happens by itself. The core statement stays his: he can reword it
//! before confirming. A proposal keeps its ID and its file name, so whatever already names it
//! (a lesson, another proposal) simply works once it is confirmed.
//!
//! Nothing gets lost: a rejected proposal and the original of a confirmed one lie in
//! `papierkorb/eingang/knoten/` with a line saying when, and each step can be taken back.
//!
//! Everything in `eingang/` is untrusted: paths come from the folder listing, links are not
//! followed, and the check of `lern pruefe` runs before anything reaches `knoten/`. An MCP server
//! may be writing to the same folder at the same moment, so all of it runs under its lock.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::Serialize;
use serde_yaml::Value as Yaml;

use crate::atomic::{mit_wiederholung, remove_file, write_atomic_new};
use crate::bearbeiten::{aendere_text, mit_koerper, titel_yaml, Aenderung};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::gehirn::pruefe_uebernahme;
use crate::lektion::Schwere;
use crate::objekte::{self, Typ};
use crate::{bruecke, Id, Vault};

pub const ORDNER: &str = "eingang/knoten";
pub const ABLAGE: &str = "papierkorb/eingang/knoten";
const ZIEL: &str = "knoten";
const FELD_ABGELEHNT: &str = "abgelehnt";
const FELD_UEBERNOMMEN: &str = "uebernommen";
/// A body that only speaks to the one who decides, as the tutor and the import write it. On a
/// card it would stand where the answer belongs.
const NUR_HINWEIS: &str = "Vorschlag aus ";

/// Something a proposal points to, with a name a person can read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorschlagBezug.ts"))]
pub struct VorschlagBezug {
    pub id: String,
    pub titel: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KnotenVorschlag.ts"))]
pub struct KnotenVorschlag {
    pub id: String,
    pub titel: String,
    pub art: Option<String>,
    pub aussage: String,
    /// The text below the frontmatter as it would become part of the node.
    pub text: String,
    /// What the proposer told the one who decides; it does not go along.
    pub hinweis: Option<String>,
    pub aliase: Vec<String>,
    pub gueltig_wenn: Option<String>,
    pub grenzfaelle: Vec<String>,
    pub fallen: Vec<String>,
    pub themen: Vec<VorschlagBezug>,
    /// Nodes it builds on that are not confirmed: still proposals, rejected or gone.
    pub offen: Vec<VorschlagBezug>,
    pub quelle: Option<String>,
    pub erstellt: Option<String>,
    /// Set for a rejected proposal.
    pub abgelehnt: Option<String>,
    /// State of the file, to be named when changing it.
    pub stand: String,
}

/// What the view "Eingang" shows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EingangStand.ts"))]
pub struct EingangStand {
    pub vorschlaege: Vec<KnotenVorschlag>,
    pub abgelehnt: Vec<KnotenVorschlag>,
    /// Files in the folder that are no readable node, with the reason.
    pub kaputt: Vec<String>,
    /// Other drafts waiting in `eingang/`, which only the bridge handles so far.
    pub weitere: u32,
}

/// What the learner decided about a proposal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Uebernommen.ts"))]
pub struct Uebernommen {
    pub id: String,
    pub titel: String,
    /// State of the new file, to take the step back.
    pub stand: String,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// The real Markdown files directly in `dir`, sorted. Links stay out: this folder is untrusted.
fn dateien(dir: &Path) -> Result<Vec<PathBuf>> {
    let eintraege = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(dir)(e)),
    };
    let mut out = Vec::new();
    for e in eintraege {
        let e = e.map_err(io(dir))?;
        let echt = e.file_type().map_err(io(e.path()))?.is_file();
        if echt && e.path().extension().is_some_and(|x| x == "md") {
            out.push(e.path());
        }
    }
    out.sort();
    Ok(out)
}

/// The file with this ID in `dir`, with its text and document. The name is only a hint.
fn finde(dir: &Path, id: Id) -> Result<Option<(PathBuf, String, Document)>> {
    for path in dateien(dir)? {
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        if let Ok(doc) = frontmatter::parse(&text) {
            if doc.id() == Some(id) && doc.get_str("typ") == Some(Typ::Knoten.as_str()) {
                return Ok(Some((path, text, doc)));
            }
        }
    }
    Ok(None)
}

fn liste_von(doc: &Document, key: &str) -> Vec<String> {
    doc.meta
        .get(key)
        .and_then(Yaml::as_sequence)
        .map(|s| {
            s.iter()
                .filter_map(Yaml::as_str)
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// IDs of the nodes this one builds on or may be mixed up with, in whichever form it holds them.
fn verweise(doc: &Document) -> BTreeSet<Id> {
    fn ids(y: &Yaml, out: &mut BTreeSet<Id>) {
        match y {
            Yaml::Sequence(s) => s.iter().for_each(|x| ids(x, out)),
            Yaml::String(s) => out.extend(s.trim().parse::<Id>()),
            _ => {}
        }
    }
    let mut out = BTreeSet::new();
    for key in ["folgt_aus", "verwechselbar_mit"] {
        if let Some(y) = doc.meta.get(key) {
            ids(y, &mut out);
        }
    }
    out
}

/// A body that only speaks to the one who decides stays behind; the rest becomes the node.
fn teile_text(doc: &Document) -> (String, Option<String>) {
    let text = doc.body.trim();
    if text.starts_with(NUR_HINWEIS) {
        (String::new(), Some(text.to_string()))
    } else {
        (text.to_string(), None)
    }
}

/// The titles of everything a proposal can point to.
struct Namen {
    themen: Vec<VorschlagBezug>,
    knoten: BTreeSet<Id>,
    wartend: Vec<VorschlagBezug>,
}

impl Namen {
    fn laden(vault: &Vault, wartend: Vec<VorschlagBezug>) -> Result<Namen> {
        let bezug = |o: &objekte::Objekt| {
            Some(VorschlagBezug {
                id: o.id()?.to_string(),
                titel: o.titel().to_string(),
            })
        };
        Ok(Namen {
            themen: objekte::list(vault, Typ::Thema)?
                .0
                .iter()
                .filter_map(bezug)
                .collect(),
            knoten: objekte::list(vault, Typ::Knoten)?
                .0
                .iter()
                .filter_map(objekte::Objekt::id)
                .collect(),
            wartend,
        })
    }

    fn thema(&self, id: &str) -> VorschlagBezug {
        self.themen
            .iter()
            .find(|t| t.id == id)
            .cloned()
            .unwrap_or_else(|| VorschlagBezug {
                id: id.to_string(),
                titel: "unbekanntes Thema".to_string(),
            })
    }

    /// References without a confirmed node. A proposal is named by its title; one that is gone
    /// has nothing but its ID.
    fn offen(&self, doc: &Document) -> Vec<VorschlagBezug> {
        verweise(doc)
            .into_iter()
            .filter(|id| !self.knoten.contains(id) && doc.id() != Some(*id))
            .map(|id| {
                let id = id.to_string();
                let titel = self.wartend.iter().find(|w| w.id == id);
                VorschlagBezug {
                    titel: titel.map_or_else(|| id.clone(), |w| w.titel.clone()),
                    id,
                }
            })
            .collect()
    }

    fn vorschlag(&self, text: &str, doc: &Document) -> Option<KnotenVorschlag> {
        let wort = |key: &str| doc.get_str(key).map(str::trim).map(str::to_string);
        let (inhalt, hinweis) = teile_text(doc);
        Some(KnotenVorschlag {
            id: doc.id()?.to_string(),
            titel: wort("titel").unwrap_or_default(),
            art: wort("art"),
            aussage: wort("aussage").unwrap_or_default(),
            text: inhalt,
            hinweis,
            aliase: liste_von(doc, "aliase"),
            gueltig_wenn: wort("gueltig_wenn"),
            grenzfaelle: liste_von(doc, "grenzfaelle"),
            fallen: liste_von(doc, "fallen"),
            themen: liste_von(doc, "themen")
                .iter()
                .map(|t| self.thema(t))
                .collect(),
            offen: self.offen(doc),
            quelle: wort("quelle"),
            erstellt: wort("erstellt"),
            abgelehnt: wort(FELD_ABGELEHNT),
            stand: bruecke::stand(text.as_bytes()),
        })
    }
}

/// Files that are no node go to `kaputt`: a reason beats a proposal that silently never shows.
fn lies_ordner(dir: &Path, kaputt: &mut Vec<String>) -> Result<Vec<(String, Document)>> {
    let mut out = Vec::new();
    for path in dateien(dir)? {
        let name = path
            .file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
        let text = std::fs::read_to_string(&path).map_err(|e| e.to_string());
        let doc = text
            .as_deref()
            .map_err(Clone::clone)
            .and_then(frontmatter::parse);
        match (text, doc) {
            (Ok(t), Ok(d)) if d.id().is_some() && d.get_str("typ") == Some("knoten") => {
                out.push((t, d));
            }
            (_, Ok(_)) => kaputt.push(format!("{name}: kein Knoten mit gültiger ID")),
            (_, Err(e)) => kaputt.push(format!("{name}: {e}")),
        }
    }
    Ok(out)
}

/// How many other drafts wait: everything in `eingang/` but feedback and node proposals.
fn weitere(vault: &Vault) -> Result<u32> {
    let zaehlung = super::counts(vault)?;
    let md: usize = zaehlung
        .iter()
        .filter(|(k, _)| !matches!(k.as_str(), "feedback" | "knoten" | "applets"))
        .map(|(_, n)| n)
        .sum();
    // An applet is a folder without Markdown.
    let applets = std::fs::read_dir(vault.path("eingang/applets"))
        .map(|d| d.flatten().filter(|e| e.path().is_dir()).count())
        .unwrap_or(0);
    Ok(u32::try_from(md + applets).unwrap_or(u32::MAX))
}

/// What waits for a decision, the oldest first, and what was rejected, the latest first.
pub fn liste(vault: &Vault) -> Result<EingangStand> {
    let mut kaputt = Vec::new();
    let offen = lies_ordner(&vault.path(ORDNER), &mut kaputt)?;
    let wartend = offen
        .iter()
        .filter_map(|(_, d)| {
            Some(VorschlagBezug {
                id: d.id()?.to_string(),
                titel: d.get_str("titel").unwrap_or_default().to_string(),
            })
        })
        .collect();
    let namen = Namen::laden(vault, wartend)?;
    let vorschlaege = offen
        .iter()
        .filter_map(|(t, d)| namen.vorschlag(t, d))
        .collect();
    let mut abgelegt: Vec<KnotenVorschlag> = lies_ordner(&vault.path(ABLAGE), &mut Vec::new())?
        .iter()
        .filter(|(_, d)| d.meta.contains_key(FELD_ABGELEHNT))
        .filter_map(|(t, d)| namen.vorschlag(t, d))
        .collect();
    abgelegt.sort_by(|a, b| b.abgelehnt.cmp(&a.abgelehnt));
    Ok(EingangStand {
        vorschlaege,
        abgelehnt: abgelegt,
        kaputt,
        weitere: weitere(vault)?,
    })
}

/// A proposal the learner confirmed, as its original in the archive remembers it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bestaetigt {
    pub id: Id,
    pub titel: String,
    pub t: DateTime<FixedOffset>,
}

/// Every confirmation that still stands, in file order. Taking one back removes its original.
pub fn bestaetigte(vault: &Vault) -> Result<Vec<Bestaetigt>> {
    Ok(lies_ordner(&vault.path(ABLAGE), &mut Vec::new())?
        .iter()
        .filter_map(|(_, d)| {
            let t = d.get_str(FELD_UEBERNOMMEN)?;
            Some(Bestaetigt {
                id: d.id()?,
                titel: d.get_str("titel").unwrap_or_default().to_string(),
                t: DateTime::parse_from_rfc3339(t.trim()).ok()?,
            })
        })
        .collect())
}

fn zeit_zeile(wert: &str) -> Result<(String, Yaml)> {
    let (yaml, wert) = titel_yaml(wert)?;
    Ok((yaml, Yaml::String(wert)))
}

fn iso(jetzt: DateTime<FixedOffset>) -> String {
    jetzt.to_rfc3339_opts(SecondsFormat::Secs, false)
}

/// The file in the place it goes to, with the line saying what happened to it.
fn mit_marke(path: &Path, text: &str, feld: &str, jetzt: DateTime<FixedOffset>) -> Result<String> {
    let aenderung: Aenderung = (feld, Some(zeit_zeile(&iso(jetzt))?));
    aendere_text(path, text, &[aenderung], false, true)
}

fn ohne_marke(path: &Path, text: &str, feld: &str) -> Result<String> {
    aendere_text(path, text, &[(feld, None)], false, true)
}

fn name_von(path: &Path) -> Result<&std::ffi::OsStr> {
    path.file_name()
        .ok_or_else(|| Error::InvalidObject(format!("{} has no name", path.display())))
}

/// The proposal as it is now, if it is still the one the learner saw.
fn offener_vorschlag(vault: &Vault, id: Id, stand: &str) -> Result<(PathBuf, String, Document)> {
    let (path, text, doc) = finde(&vault.path(ORDNER), id)?
        .ok_or_else(|| abgelehnt("Diesen Vorschlag gibt es nicht mehr im Eingang."))?;
    if bruecke::stand(text.as_bytes()) != stand {
        return Err(abgelehnt(
            "Der Vorschlag hat sich inzwischen geändert. Sieh ihn dir noch einmal an.",
        ));
    }
    Ok((path, text, doc))
}

/// One sentence, as FORMAT.md asks for: a line break typed into the field is a blank.
fn aussage_zeile(aussage: &str) -> Result<(String, String)> {
    let aussage = aussage.split_whitespace().collect::<Vec<_>>().join(" ");
    if aussage.is_empty() {
        return Err(abgelehnt("Die Kernaussage fehlt."));
    }
    titel_yaml(&aussage)
}

/// The references left once `fehlen` is gone. A justification with a missing premise goes
/// entirely (like in the brain): the rest would claim it follows from less than it does.
fn ohne_verweise(
    doc: &Document,
    fehlen: &BTreeSet<Id>,
) -> Vec<(&'static str, Option<(String, Yaml)>)> {
    fn gibt_es(y: &Yaml, fehlen: &BTreeSet<Id>) -> bool {
        y.as_str()
            .and_then(|s| s.trim().parse::<Id>().ok())
            .is_none_or(|id| !fehlen.contains(&id))
    }
    fn flow(y: &Yaml) -> String {
        match y {
            Yaml::Sequence(s) => {
                format!("[{}]", s.iter().map(flow).collect::<Vec<_>>().join(", "))
            }
            Yaml::String(s) => s.clone(),
            _ => String::new(),
        }
    }
    let mut out = Vec::new();
    if let Some(Yaml::Sequence(s)) = doc.meta.get("folgt_aus") {
        let flach = s.iter().any(|x| !x.is_sequence());
        let bleibt: Vec<Yaml> = if flach {
            // A flat list reads as one justification.
            let ganz = s.iter().all(|x| gibt_es(x, fehlen));
            if ganz {
                s.clone()
            } else {
                Vec::new()
            }
        } else {
            s.iter()
                .filter(|b| {
                    b.as_sequence()
                        .is_some_and(|m| m.iter().all(|x| gibt_es(x, fehlen)))
                })
                .cloned()
                .collect()
        };
        if bleibt.len() != s.len() {
            let wert = Yaml::Sequence(bleibt);
            let leer = wert.as_sequence().is_some_and(Vec::is_empty);
            out.push(("folgt_aus", (!leer).then(|| (flow(&wert), wert))));
        }
    }
    if let Some(Yaml::Sequence(s)) = doc.meta.get("verwechselbar_mit") {
        let bleibt: Vec<Yaml> = s.iter().filter(|x| gibt_es(x, fehlen)).cloned().collect();
        if bleibt.len() != s.len() {
            let leer = bleibt.is_empty();
            let wert = Yaml::Sequence(bleibt);
            out.push(("verwechselbar_mit", (!leer).then(|| (flow(&wert), wert))));
        }
    }
    out
}

/// Takes a proposal over: `aussage` and `text` are what the learner made of it. With `ohne_offene`
/// references to nodes that do not exist are dropped; without it they stop the step, because a
/// node pointing nowhere would be a finding of `lern pruefe` from then on.
pub fn bestaetigen(
    vault: &Vault,
    id: Id,
    stand: &str,
    aussage: &str,
    text: &str,
    ohne_offene: bool,
    jetzt: DateTime<FixedOffset>,
) -> Result<Uebernommen> {
    let _sperre = bruecke::sperre_nehmen(vault)?;
    let (path, alt, doc) = offener_vorschlag(vault, id, stand)?;
    if objekte::find(vault, id)?.is_some() {
        return Err(abgelehnt(format!(
            "Die ID {id} gibt es schon im Vault, der Vorschlag bleibt im Eingang."
        )));
    }
    let namen = Namen::laden(vault, Vec::new())?;
    let offen = namen.offen(&doc);
    if !offen.is_empty() && !ohne_offene {
        let liste: Vec<&str> = offen.iter().map(|o| o.titel.as_str()).collect();
        return Err(abgelehnt(format!(
            "Der Vorschlag verweist auf etwas, das noch kein Knoten ist: {}.",
            liste.join(", ")
        )));
    }
    let (yaml, wert) = aussage_zeile(aussage)?;
    let fehlen: BTreeSet<Id> = offen.iter().filter_map(|o| o.id.parse().ok()).collect();
    let mut aenderungen: Vec<Aenderung> = vec![("aussage", Some((yaml, Yaml::String(wert))))];
    for (key, wert) in ohne_verweise(&doc, &fehlen) {
        aenderungen.push((key, wert));
    }
    let neu = aendere_text(&path, &alt, &aenderungen, false, true)?;
    let mut koerper = text.trim().to_string();
    if !koerper.is_empty() {
        koerper.push('\n');
    }
    let neu = mit_koerper(&neu, &koerper)?;

    let fehler: Vec<String> = pruefe_uebernahme(vault, &neu)?
        .into_iter()
        .filter(|b| b.schwere == Schwere::Fehler)
        .map(|b| b.text)
        .collect();
    if !fehler.is_empty() {
        return Err(abgelehnt(fehler.join(" ")));
    }

    let name = name_von(&path)?;
    let original = schreibe_frei(
        &vault.path(ABLAGE),
        name,
        id,
        mit_marke(&path, &alt, FELD_UEBERNOMMEN, jetzt)?.as_bytes(),
    )?;
    let geschrieben = schreibe_frei(&vault.path(ZIEL), name, id, neu.as_bytes()).and_then(|ziel| {
        entferne_gelesene(&path, &alt).inspect_err(|_| {
            let _ = remove_file(&ziel);
        })
    });
    if let Err(e) = geschrieben {
        // Best effort: the proposal is still in place, the copy would only be a stray.
        let _ = remove_file(&original);
        return Err(e);
    }
    Ok(Uebernommen {
        id: id.to_string(),
        titel: doc.get_str("titel").unwrap_or_default().to_string(),
        stand: bruecke::stand(neu.as_bytes()),
    })
}

/// Takes a confirmation back: the proposal stands in the inbox as it came. Only as long as the
/// node is what the confirmation left: later work on it must not vanish.
pub fn zuruecknehmen(vault: &Vault, id: Id, stand: &str) -> Result<()> {
    let _sperre = bruecke::sperre_nehmen(vault)?;
    let (path, text, _) = finde(&vault.path(ZIEL), id)?
        .ok_or_else(|| abgelehnt("Diesen Knoten gibt es nicht mehr."))?;
    if bruecke::stand(text.as_bytes()) != stand {
        return Err(abgelehnt(
            "Der Knoten wurde inzwischen geändert und bleibt, wie er ist.",
        ));
    }
    let (original, alt, doc) = finde(&vault.path(ABLAGE), id)?
        .filter(|(_, _, d)| d.meta.contains_key(FELD_UEBERNOMMEN))
        .ok_or_else(|| abgelehnt("Das Original des Vorschlags fehlt, der Knoten bleibt."))?;
    drop(doc);
    let vorher = ohne_marke(&original, &alt, FELD_UEBERNOMMEN)?;
    let ziel = schreibe_frei(
        &vault.path(ORDNER),
        name_von(&original)?,
        id,
        vorher.as_bytes(),
    )?;
    if let Err(e) = entferne_gelesene(&path, &text) {
        let _ = remove_file(&ziel);
        return Err(e);
    }
    entferne_gelesene(&original, &alt)
}

/// Sets a proposal aside. It stays readable, with the time of the decision.
pub fn ablehnen(vault: &Vault, id: Id, stand: &str, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let _sperre = bruecke::sperre_nehmen(vault)?;
    let (path, text, _) = offener_vorschlag(vault, id, stand)?;
    let ziel = schreibe_frei(
        &vault.path(ABLAGE),
        name_von(&path)?,
        id,
        mit_marke(&path, &text, FELD_ABGELEHNT, jetzt)?.as_bytes(),
    )?;
    if let Err(e) = entferne_gelesene(&path, &text) {
        let _ = remove_file(&ziel);
        return Err(e);
    }
    Ok(())
}

/// Puts a rejected proposal back into the inbox.
pub fn zurueckholen(vault: &Vault, id: Id) -> Result<()> {
    let _sperre = bruecke::sperre_nehmen(vault)?;
    let (path, text, _) = finde(&vault.path(ABLAGE), id)?
        .filter(|(_, _, d)| d.meta.contains_key(FELD_ABGELEHNT))
        .ok_or_else(|| abgelehnt("Diesen Vorschlag gibt es nicht mehr."))?;
    let ziel = schreibe_frei(
        &vault.path(ORDNER),
        name_von(&path)?,
        id,
        ohne_marke(&path, &text, FELD_ABGELEHNT)?.as_bytes(),
    )?;
    if let Err(e) = entferne_gelesene(&path, &text) {
        let _ = remove_file(&ziel);
        return Err(e);
    }
    Ok(())
}

/// Deletes a file whose content moved elsewhere, but only while it still is the `text` that was read.
fn entferne_gelesene(path: &Path, text: &str) -> Result<()> {
    entferne_gelesene_mit(path, text, |p| std::fs::remove_file(p))
}

/// Unlike `atomic::remove_file`, every attempt compares the content again: programs outside the app
/// ignore the lock and may save the file during the wait. A file that is already gone is fine, or
/// the caller's rollback would delete the only copy left.
fn entferne_gelesene_mit(
    path: &Path,
    text: &str,
    mut entfernen: impl FnMut(&Path) -> std::io::Result<()>,
) -> Result<()> {
    let ergebnis = mit_wiederholung(|| {
        let unveraendert = std::fs::read(path)? == text.as_bytes();
        if unveraendert {
            entfernen(path)?;
        }
        Ok(unveraendert)
    });
    crate::datei_cache::ungueltig(path);
    match ergebnis {
        Ok(true) => Ok(()),
        Ok(false) => Err(abgelehnt(
            "Die Datei wurde inzwischen geändert und bleibt, wie sie ist.",
        )),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io(path)(e)),
    }
}

/// Writes `bytes` into `dir/name` without clobbering another object's file. If `dir/name` already
/// exists with the same `id` (left over from an interrupted move), replaces it atomically; if it
/// belongs to another object, falls back to `<stem>-<id>.md` so moves never get stuck on
/// `AlreadyExists`.
fn schreibe_frei(dir: &Path, name: &std::ffi::OsStr, id: Id, bytes: &[u8]) -> Result<PathBuf> {
    let ziel = dir.join(name);
    match write_atomic_new(&ziel, bytes) {
        Ok(()) => Ok(ziel),
        Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::AlreadyExists => {
            if hat_id(&ziel, id) {
                crate::atomic::write_atomic(&ziel, bytes)?;
                return Ok(ziel);
            }
            let stamm = Path::new(name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("knoten");
            let alt = dir.join(format!("{stamm}-{id}.md"));
            match write_atomic_new(&alt, bytes) {
                Ok(()) => Ok(alt),
                Err(Error::Io { source, .. })
                    if source.kind() == std::io::ErrorKind::AlreadyExists && hat_id(&alt, id) =>
                {
                    crate::atomic::write_atomic(&alt, bytes)?;
                    Ok(alt)
                }
                Err(e) => Err(e),
            }
        }
        Err(e) => Err(e),
    }
}

fn hat_id(pfad: &Path, id: Id) -> bool {
    std::fs::read_to_string(pfad)
        .ok()
        .and_then(|t| frontmatter::parse(&t).ok())
        .and_then(|d| d.id())
        == Some(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gehirn::Gehirn;
    use crate::{gehirn, karten};
    use chrono::{DateTime, NaiveDate};

    struct Welt {
        _dir: tempfile::TempDir,
        v: Vault,
        thema: Id,
    }

    fn welt() -> Welt {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Fach", None).unwrap();
        let thema = objekte::create(&v, Typ::Thema, "Federn", fach.id()).unwrap();
        Welt {
            _dir: dir,
            v,
            thema: thema.id().unwrap(),
        }
    }

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-10-31T18:00:00+01:00").unwrap()
    }

    impl Welt {
        fn vorschlag(&self, titel: &str, mehr: &str, text: &str) -> Id {
            let id = Id::new();
            let datei = format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: formel\n\
                 aussage: Von der KI formuliert\nthemen:\n- {}\nquelle: mcp\nvorbild: true\n{mehr}---\n{text}",
                self.thema
            );
            let pfad = self.v.path(ORDNER).join(format!("{id}-x.md"));
            std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
            std::fs::write(pfad, datei).unwrap();
            id
        }

        fn eintrag(&self, id: Id) -> KnotenVorschlag {
            liste(&self.v)
                .unwrap()
                .vorschlaege
                .into_iter()
                .find(|k| k.id == id.to_string())
                .unwrap()
        }

        fn bestaetige(&self, id: Id, aussage: &str) -> Result<Uebernommen> {
            let k = self.eintrag(id);
            bestaetigen(&self.v, id, &k.stand, aussage, &k.text, false, jetzt())
        }

        fn im_ordner(&self, ordner: &str) -> usize {
            dateien(&self.v.path(ordner)).unwrap().len()
        }
    }

    #[test]
    fn a_confirmed_proposal_keeps_id_and_file_and_takes_the_own_words() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "$F = -Dx$\n");
        let k = w.eintrag(id);
        assert_eq!(k.aussage, "Von der KI formuliert");
        assert_eq!(k.themen[0].titel, "Federn");
        assert_eq!(k.quelle.as_deref(), Some("mcp"));

        let u = w
            .bestaetige(id, "Die Kraft\nwächst: linear mit $x$")
            .unwrap();
        assert_eq!(u.titel, "Hooke");
        let o = objekte::find(&w.v, id).unwrap().unwrap();
        assert!(o.path.starts_with(w.v.path("knoten")));
        assert!(o.path.ends_with(format!("{id}-x.md")));
        assert_eq!(
            o.doc.get_str("aussage"),
            Some("Die Kraft wächst: linear mit $x$")
        );
        // What the frontmatter held stays, also what belongs to the learner.
        assert_eq!(o.doc.get_str("quelle"), Some("mcp"));
        assert_eq!(o.doc.meta.get("vorbild"), Some(&Yaml::Bool(true)));
        assert_eq!(o.doc.body, "$F = -Dx$\n");
        assert_eq!(w.im_ordner(ORDNER), 0);
        assert!(liste(&w.v).unwrap().vorschlaege.is_empty());
        // The first wording stays readable.
        let (_, alt, _) = finde(&w.v.path(ABLAGE), id).unwrap().unwrap();
        assert!(alt.contains("Von der KI formuliert"));
        assert!(liste(&w.v).unwrap().abgelehnt.is_empty(), "no rejection");
    }

    #[test]
    fn a_lesson_naming_the_node_works_once_it_is_confirmed() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "$F = -Dx$\n");
        let fach = objekte::list(&w.v, Typ::Fach).unwrap().0[0].id().unwrap();
        let mut l = objekte::create(&w.v, Typ::Lektion, "Federn", Some(fach)).unwrap();
        l.doc.set("thema", w.thema.to_string());
        l.doc
            .set("knoten", Yaml::Sequence(vec![id.to_string().into()]));
        l.doc.body = format!("## Eins {{#s-eins lehrt={id}}}\nText\n");
        frontmatter::write(&l.path, &l.doc).unwrap();

        let vorher = Gehirn::laden(&w.v).unwrap();
        assert!(vorher.lektionen[&l.id().unwrap()].knoten.is_empty());

        w.bestaetige(id, "Eigene Worte").unwrap();
        let g = Gehirn::laden(&w.v).unwrap();
        assert!(g.knoten.contains_key(&id));
        assert_eq!(g.lektionen[&l.id().unwrap()].knoten, vec![id]);
        assert!(gehirn::pruefe_knoten(&w.v).unwrap().befunde.is_empty());
        // A formula node is a card from now on, with its ID in the log.
        let heute = NaiveDate::from_ymd_opt(2026, 10, 31).unwrap();
        assert!(karten::alle_fragen(&w.v, heute)
            .unwrap()
            .iter()
            .any(|f| f.contains("Hooke")));
    }

    #[test]
    fn an_empty_statement_or_a_changed_file_stops_it() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "");
        assert!(w.bestaetige(id, "  \n ").is_err());
        assert_eq!(w.im_ordner(ORDNER), 1);
        assert_eq!(w.im_ordner("knoten"), 0);
        let e = bestaetigen(&w.v, id, "falsch", "Satz", "", false, jetzt()).unwrap_err();
        assert!(e.to_string().contains("geändert"), "{e}");
        assert!(ablehnen(&w.v, id, "falsch", jetzt()).is_err());
    }

    #[test]
    fn a_broken_reference_is_refused_with_the_check_of_lern_pruefe() {
        let w = welt();
        let id = w.vorschlag("Hooke", &format!("fach: {}\n", Id::new()), "");
        let e = w.bestaetige(id, "Satz").unwrap_err();
        assert!(e.to_string().contains("gibt es im Vault nicht"), "{e}");
        assert_eq!(w.im_ordner(ORDNER), 1);
        assert_eq!(w.im_ordner(ABLAGE), 0);
    }

    #[test]
    fn a_node_id_is_never_taken_twice() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "");
        let alt = std::fs::read(&dateien(&w.v.path(ORDNER)).unwrap()[0]).unwrap();
        w.bestaetige(id, "Satz").unwrap();
        // A proposal that borrows the ID of a node, from a sync or from an AI.
        std::fs::write(w.v.path(ORDNER).join("kopie.md"), alt).unwrap();
        assert!(w
            .bestaetige(id, "Anders")
            .unwrap_err()
            .to_string()
            .contains("schon"));
        let o = objekte::find(&w.v, id).unwrap().unwrap();
        assert_eq!(o.doc.get_str("aussage"), Some("Satz"));
    }

    #[test]
    fn a_premise_first_or_the_reference_goes_by_choice() {
        let w = welt();
        let basis = w.vorschlag("Basis", "", "");
        let weg = Id::new();
        let oben = w.vorschlag(
            "Oben",
            &format!("folgt_aus:\n- - {basis}\n- - {weg}\nverwechselbar_mit:\n- {basis}\n"),
            "",
        );
        let k = w.eintrag(oben);
        let namen: Vec<&str> = k.offen.iter().map(|o| o.titel.as_str()).collect();
        assert!(namen.contains(&"Basis"), "{namen:?}");
        assert!(w.bestaetige(oben, "Satz").is_err());

        w.bestaetige(basis, "Grund").unwrap();
        assert_eq!(w.eintrag(oben).offen.len(), 1);
        assert!(w.bestaetige(oben, "Satz").is_err());

        let k = w.eintrag(oben);
        bestaetigen(&w.v, oben, &k.stand, "Satz", "", true, jetzt()).unwrap();
        let g = Gehirn::laden(&w.v).unwrap();
        assert_eq!(g.knoten[&oben].folgt_aus, vec![vec![basis]]);
        assert_eq!(g.knoten[&oben].verwechselbar_mit, vec![basis]);
        assert!(gehirn::pruefe_knoten(&w.v).unwrap().befunde.is_empty());
    }

    #[test]
    fn a_note_to_the_decider_stays_out_of_the_node() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "Vorschlag aus der Tutor-Sitzung „Federn“.\n");
        let k = w.eintrag(id);
        assert_eq!(k.text, "");
        assert!(k.hinweis.as_deref().unwrap().starts_with("Vorschlag aus"));
        w.bestaetige(id, "Satz").unwrap();
        assert_eq!(objekte::find(&w.v, id).unwrap().unwrap().doc.body, "");
    }

    #[test]
    fn a_confirmation_can_be_taken_back_while_the_node_is_untouched() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "Text\n");
        let vorher = std::fs::read(&dateien(&w.v.path(ORDNER)).unwrap()[0]).unwrap();
        let u = w.bestaetige(id, "Eigene Worte").unwrap();
        zuruecknehmen(&w.v, id, &u.stand).unwrap();
        assert!(objekte::find(&w.v, id).unwrap().is_none());
        assert_eq!(w.im_ordner(ABLAGE), 0);
        let jetzt_da = std::fs::read(&dateien(&w.v.path(ORDNER)).unwrap()[0]).unwrap();
        assert_eq!(jetzt_da, vorher, "the proposal as it came");

        let u = w.bestaetige(id, "Eigene Worte").unwrap();
        let o = objekte::find(&w.v, id).unwrap().unwrap();
        std::fs::write(&o.path, format!("{}\nDazu.\n", o.doc.render())).unwrap();
        assert!(zuruecknehmen(&w.v, id, &u.stand).is_err());
        assert!(objekte::find(&w.v, id).unwrap().is_some());
    }

    #[test]
    fn a_rejected_proposal_stays_readable_and_can_come_back() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "Text\n");
        let k = w.eintrag(id);
        let vorher = std::fs::read(&dateien(&w.v.path(ORDNER)).unwrap()[0]).unwrap();
        ablehnen(&w.v, id, &k.stand, jetzt()).unwrap();

        let s = liste(&w.v).unwrap();
        assert!(s.vorschlaege.is_empty());
        assert_eq!(s.abgelehnt[0].titel, "Hooke");
        assert_eq!(
            s.abgelehnt[0].abgelehnt.as_deref(),
            Some("2026-10-31T18:00:00+01:00")
        );
        // No object folder: no reader of nodes, no card.
        assert!(objekte::find(&w.v, id).unwrap().is_none());

        zurueckholen(&w.v, id).unwrap();
        assert_eq!(w.im_ordner(ABLAGE), 0);
        let wieder = std::fs::read(&dateien(&w.v.path(ORDNER)).unwrap()[0]).unwrap();
        assert_eq!(wieder, vorher);
    }

    #[test]
    fn what_is_no_node_is_named_and_other_drafts_are_counted() {
        let w = welt();
        std::fs::create_dir_all(w.v.path(ORDNER)).unwrap();
        std::fs::write(w.v.path(ORDNER).join("a.md"), "---\ntitel: offen\n").unwrap();
        std::fs::write(w.v.path(ORDNER).join("b.md"), "---\ntyp: notiz\n---\n").unwrap();
        std::fs::create_dir_all(w.v.path("eingang/lektionen")).unwrap();
        std::fs::write(w.v.path("eingang/lektionen/l.md"), "x").unwrap();
        std::fs::create_dir_all(w.v.path("eingang/applets/feder")).unwrap();
        std::fs::create_dir_all(w.v.path("eingang/feedback")).unwrap();
        std::fs::write(w.v.path("eingang/feedback/f.md"), "x").unwrap();
        let s = liste(&w.v).unwrap();
        assert_eq!(s.kaputt.len(), 2);
        assert!(s.vorschlaege.is_empty());
        assert_eq!(s.weitere, 2);
    }

    #[test]
    fn every_move_drops_the_removed_file_from_the_cache() {
        let w = welt();
        let id = w.vorschlag("Hooke", "", "Text\n");
        let name = format!("{id}-x.md");
        let im_cache = |ordner: &str| {
            let p = w.v.path(ordner).join(&name);
            crate::datei_cache::lies_bytes_pfad(&p).unwrap();
            assert!(crate::datei_cache::global_enthaelt(&p));
            p
        };
        let weg = |p: &Path| {
            assert!(!p.exists());
            assert!(!crate::datei_cache::global_enthaelt(p), "{}", p.display());
        };

        let stand = w.eintrag(id).stand;
        let p = im_cache(ORDNER);
        ablehnen(&w.v, id, &stand, jetzt()).unwrap();
        weg(&p);

        let p = im_cache(ABLAGE);
        zurueckholen(&w.v, id).unwrap();
        weg(&p);

        let p = im_cache(ORDNER);
        let u = w.bestaetige(id, "Eigene Worte").unwrap();
        weg(&p);

        let (knoten, original) = (im_cache(ZIEL), im_cache(ABLAGE));
        zuruecknehmen(&w.v, id, &u.stand).unwrap();
        weg(&knoten);
        weg(&original);
    }

    #[test]
    fn delete_waits_out_a_lock_but_keeps_a_file_saved_meanwhile() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.md");
        let gesperrt = || std::io::Error::from(std::io::ErrorKind::PermissionDenied);

        std::fs::write(&p, "alt").unwrap();
        let mut versuche = 0;
        entferne_gelesene_mit(&p, "alt", |p| {
            versuche += 1;
            if versuche == 1 {
                return Err(gesperrt());
            }
            std::fs::remove_file(p)
        })
        .unwrap();
        assert_eq!(versuche, 2);
        assert!(!p.exists());

        // Already gone counts as deleted.
        entferne_gelesene(&p, "alt").unwrap();

        std::fs::write(&p, "alt").unwrap();
        let mut versuche = 0;
        let r = entferne_gelesene_mit(&p, "alt", |p| {
            versuche += 1;
            std::fs::write(p, "neu").unwrap();
            Err(gesperrt())
        });
        assert!(matches!(r, Err(Error::Rejected(_))), "{r:?}");
        assert_eq!(versuche, 1);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "neu");
    }

    #[test]
    fn filename_collision_in_ablage_does_not_block_ablehnen() {
        let w = welt();
        let id = Id::new();
        let anderes = Id::new();
        std::fs::create_dir_all(w.v.path(ABLAGE)).unwrap();
        std::fs::write(
            w.v.path(ABLAGE).join("hooke.md"),
            format!("---\nid: {anderes}\ntyp: knoten\nschema: 1\ntitel: Andere\nabgelehnt: 2026-10-01T10:00:00+01:00\n---\n"),
        )
        .unwrap();
        std::fs::create_dir_all(w.v.path(ORDNER)).unwrap();
        std::fs::write(
            w.v.path(ORDNER).join("hooke.md"),
            format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: Hooke\nart: gesetz\naussage: F = -kx\n---\n"
            ),
        )
        .unwrap();
        let stand = liste(&w.v).unwrap().vorschlaege[0].stand.clone();
        ablehnen(&w.v, id, &stand, jetzt()).unwrap();
        assert_eq!(w.im_ordner(ORDNER), 0);
        assert_eq!(w.im_ordner(ABLAGE), 2);
        zurueckholen(&w.v, id).unwrap();
        assert_eq!(w.im_ordner(ORDNER), 1);
    }
}
