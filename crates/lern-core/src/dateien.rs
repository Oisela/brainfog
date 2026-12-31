//! Files in the user's own folders (a Google Drive folder, a "Datei-Vault"), see
//! `docs/format/dateien.md`. The folder holds only a small recognition file; what the app knows
//! about each file lives as events in `dateien/` of the Git vault and is recomputed from them.
//! Files there are plain files: no frontmatter, no ID in the name, and they are never read here.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::{read_json_object, write_atomic_new, write_json};
use crate::error::{io, Error, Result};
use crate::log::{self, Event};
use crate::vault::LOCAL_DIR;
use crate::{Id, Vault};

pub mod dokument;
pub mod tutor;

/// Log folder of the memory in the Git vault.
pub const ORDNER: &str = "dateien";
/// The one file the app writes into a Datei-Vault.
pub const ERKENNUNG: &str = ".lern-vault.json";
/// Version of the recognition file's format.
pub const SCHEMA: u32 = 1;
/// Kinds of files (v0.5, confirmed by the user on 13 Nov).
pub const ARTEN: &[&str] = &[
    "skript",
    "uebungsblatt",
    "altpruefung",
    "loesung",
    "buch",
    "handschrift",
    "notiz",
    "whiteboard",
    "applet",
    "lektion",
    "sonstiges",
];
/// Kinds the user and Claude may choose (14 Nov): Skript, Übung, Prüfung, Notiz, Buch,
/// Sonstiges.
pub const WAEHLBAR: &[&str] = &[
    "skript",
    "uebungsblatt",
    "altpruefung",
    "notiz",
    "buch",
    "sonstiges",
];
/// Kinds only the app gives, from the place in a Cortex: the same order as [`CORTEX_ORDNER`].
pub const APP_ARTEN: &[&str] = &["whiteboard", "applet", "lektion"];
/// Folders a Cortex gets when it is switched on.
pub const CORTEX_ORDNER: &[&str] = &["Whiteboards", "Applets", "Lektionen"];

/// Whether a directory contains all required cortex subdirectories.
pub fn ist_cortex_ordner(ordner: &Path) -> bool {
    ordner.is_dir() && CORTEX_ORDNER.iter().all(|sub| ordner.join(sub).is_dir())
}

/// A kind as it is shown today; logs before 14 Nov may hold the two no longer chosen.
pub fn heutige_art(art: &str) -> &str {
    match art {
        "loesung" => "altpruefung",
        "handschrift" => "notiz",
        a => a,
    }
}
/// Where this device keeps the local path of each Datei-Vault (`.lern/`, not in Git).
const LOKAL: &str = "dateien.json";

#[derive(Serialize, Deserialize)]
struct Erkennung {
    id: Id,
    schema: u32,
}

/// The four switches of a folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Schalter.ts"))]
pub enum Schalter {
    Cortex,
    Lesen,
    Ablegen,
    Verschieben,
}

impl Schalter {
    pub const ALLE: [Schalter; 4] = [
        Schalter::Cortex,
        Schalter::Lesen,
        Schalter::Ablegen,
        Schalter::Verschieben,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Schalter::Cortex => "cortex",
            Schalter::Lesen => "lesen",
            Schalter::Ablegen => "ablegen",
            Schalter::Verschieben => "verschieben",
        }
    }

    pub fn aus_name(name: &str) -> Option<Self> {
        Self::ALLE.into_iter().find(|s| s.name() == name)
    }

    fn standard(self) -> bool {
        self == Schalter::Lesen
    }
}

/// Result of [`einrichten`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Eingerichtet.ts"))]
pub struct Eingerichtet {
    pub id: Id,
    /// The memory already knew this folder (set up on another device): skip the onboarding.
    pub schon_bekannt: bool,
}

/// A Datei-Vault the memory knows.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DateiVault.ts"))]
pub struct DateiVault {
    pub id: Id,
    pub name: String,
    /// Where it lies on this device; `None` if it was set up on another device only.
    pub pfad: Option<String>,
}

/// What the memory knows about one file.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Datei.ts"))]
pub struct Datei {
    /// Fixed ID, survives moving and renaming.
    pub kennung: Id,
    /// Relative to the Datei-Vault, `/`-separated.
    pub pfad: String,
    pub art: Option<String>,
    pub cortex: Option<String>,
    /// Who made it (professor, script), as confirmed from a proposal of Claude.
    pub herkunft: Option<String>,
    /// On disk here. `false` is "kommt noch": known, but Drive has not brought it yet.
    pub da: bool,
}

/// The switches that apply to a folder (own setting, else the nearest parent's, else default).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "OrdnerSchalter.ts"))]
pub struct OrdnerSchalter {
    pub cortex: bool,
    pub lesen: bool,
    pub ablegen: bool,
    pub verschieben: bool,
}

/// Result of [`einlesen`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Einlesen.ts"))]
pub struct Einlesen {
    /// Files on disk.
    pub gesamt: usize,
    /// Files found for the first time, for proposals.
    pub neu: Vec<Id>,
    /// Moves and renames recognised.
    pub verschoben: usize,
}

struct Eintrag {
    pfad: String,
    /// Moved or renamed at least once (`datei_verschoben`).
    verschoben: bool,
    groesse: u64,
    geaendert: i64,
    art: Option<String>,
    cortex: Option<String>,
    herkunft: Option<String>,
}

/// Everything about one Datei-Vault, replayed from the log.
#[derive(Default)]
struct Stand {
    dateien: BTreeMap<Id, Eintrag>,
    /// Path to file ID (sorted by path); two entries on one path (two devices scanned at once):
    /// smallest ID wins (`dateien` is a `BTreeMap<Id, _>`).
    pfade: BTreeMap<String, Id>,
    schalter: HashMap<(String, Schalter), (usize, bool)>,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// Typed representation of the `datei_verschoben` log event (additive `lauf` field for undoable runs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DateiVerschobenEreignis {
    pub art: String,
    pub vault: Id,
    pub datei: Id,
    pub von: String,
    pub nach: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lauf: Option<String>,
}

pub(crate) fn ereignis(v: Value) -> Event {
    match v {
        Value::Object(m) => m,
        _ => unreachable!("events are objects"),
    }
}

fn text<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

fn kennung(e: &Event, k: &str) -> Option<Id> {
    text(e, k)?.parse().ok()
}

pub(crate) fn ereignisse(v: &Vault) -> Result<std::sync::Arc<log::LogRead>> {
    log::read_shared(&v.path(ORDNER))
}

pub(crate) fn anhaengen(v: &Vault, events: Vec<Event>) -> Result<()> {
    let geraet = v.device()?.ok_or(Error::NoDevice)?;
    log::append_many(&v.path(ORDNER), &geraet, events).map(drop)
}

/// Active Datei-Vaults and their names: the last of `vault_hinzugefuegt` and `vault_entfernt`.
fn aktive(events: &[Event]) -> BTreeMap<Id, String> {
    let mut out = BTreeMap::new();
    for e in events {
        let Some(id) = kennung(e, "vault") else {
            continue;
        };
        match text(e, "art") {
            Some("vault_hinzugefuegt") => {
                out.insert(id, text(e, "name").unwrap_or_default().to_string());
            }
            Some("vault_entfernt") => {
                out.remove(&id);
            }
            _ => {}
        }
    }
    out
}

fn stand(events: &[Event], vault: Id) -> Stand {
    let mut s = Stand::default();
    // The log comes through the sync: a path that would leave the folder is dropped.
    let pfad_von = |e, k| text(e, k).filter(|p| pruefe_pfad(p).is_ok());
    for (idx, e) in events
        .iter()
        .enumerate()
        .filter(|(_, e)| kennung(e, "vault") == Some(vault))
    {
        match text(e, "art") {
            Some("datei_neu") => {
                let (Some(id), Some(pfad)) = (kennung(e, "datei"), pfad_von(e, "pfad")) else {
                    continue;
                };
                s.dateien.entry(id).or_insert(Eintrag {
                    pfad: pfad.to_string(),
                    verschoben: false,
                    groesse: e.get("groesse").and_then(Value::as_u64).unwrap_or(0),
                    geaendert: e.get("geaendert").and_then(Value::as_i64).unwrap_or(0),
                    art: None,
                    cortex: None,
                    herkunft: None,
                });
            }
            Some("datei_verschoben") => {
                if let (Some(d), Some(nach)) = (
                    kennung(e, "datei").and_then(|id| s.dateien.get_mut(&id)),
                    pfad_von(e, "nach"),
                ) {
                    d.pfad = nach.to_string();
                    d.verschoben = true;
                }
            }
            Some("datei_geaendert") => {
                let groesse = e.get("groesse").and_then(Value::as_u64);
                let geaendert = e.get("geaendert").and_then(Value::as_i64);
                if let (Some(d), Some(g), Some(t)) = (
                    kennung(e, "datei").and_then(|id| s.dateien.get_mut(&id)),
                    groesse,
                    geaendert,
                ) {
                    (d.groesse, d.geaendert) = (g, t);
                }
            }
            Some("datei_eingeordnet") => {
                if let (Some(d), Some(art)) = (
                    kennung(e, "datei").and_then(|id| s.dateien.get_mut(&id)),
                    text(e, "dateiart"),
                ) {
                    d.art = Some(heutige_art(art).to_string());
                    d.cortex = text(e, "cortex").map(str::to_string);
                    d.herkunft = text(e, "herkunft").map(str::to_string);
                }
            }
            Some("ordner_schalter") => {
                let schalter = text(e, "schalter").and_then(Schalter::aus_name);
                let an = e.get("an").and_then(Value::as_bool);
                if let (Some(o), Some(sch), Some(an)) = (text(e, "ordner"), schalter, an) {
                    s.schalter.insert((o.to_string(), sch), (idx, an));
                }
            }
            _ => {}
        }
    }
    for (&id, d) in &s.dateien {
        s.pfade.entry(d.pfad.clone()).or_insert(id);
    }
    s
}

/// [`stand`] of the current log. Replaying thousands of files took milliseconds on every call
/// (search, new card, tile lookup), so the result is kept while the log is the same `Arc`: the
/// log buffer hands out the same one as long as no log file changed, so it is never stale.
fn stand_von(v: &Vault, vault: Id) -> Result<Arc<Stand>> {
    Ok(stand_aus(&ereignisse(v)?, vault))
}

fn stand_aus(log: &Arc<log::LogRead>, vault: Id) -> Arc<Stand> {
    type StandEintrag = (Weak<log::LogRead>, Id, Arc<Stand>);
    // Weak: holding the log would stop the buffer from appending to it in place. A live `Weak`
    // also keeps the allocation, so its address cannot be reused by a newer log.
    static PUFFER: Mutex<Vec<StandEintrag>> = Mutex::new(Vec::new());
    let mut p = PUFFER.lock().unwrap_or_else(PoisonError::into_inner);
    let gleich =
        |w: &Weak<log::LogRead>| w.strong_count() > 0 && std::ptr::eq(w.as_ptr(), Arc::as_ptr(log));
    if let Some((.., s)) = p.iter().find(|(w, id, _)| *id == vault && gleich(w)) {
        return Arc::clone(s);
    }
    let s = Arc::new(stand(&log.events, vault));
    p.retain(|(w, ..)| w.strong_count() > 0);
    if p.len() >= 32 {
        p.remove(0);
    }
    p.push((Arc::downgrade(log), vault, Arc::clone(&s)));
    s
}

impl Stand {
    /// Path to file ID, precomputed once per log state (sorted by path).
    fn nach_pfad(&self) -> &BTreeMap<String, Id> {
        &self.pfade
    }

    fn schalter_wert(&self, ordner: &str, s: Schalter, ci: bool) -> Option<bool> {
        if !ci {
            return self
                .schalter
                .get(&(ordner.to_string(), s))
                .map(|(_, an)| *an);
        }
        let ziel = ordner.to_lowercase();
        self.schalter
            .iter()
            .filter(|((k, sc), _)| *sc == s && k.to_lowercase() == ziel)
            .max_by_key(|(_, (idx, _))| *idx)
            .map(|(_, (_, an))| *an)
    }

    fn gilt_mit(&self, ordner: &str, s: Schalter, ci: bool) -> bool {
        if s == Schalter::Cortex {
            return self.schalter_wert(ordner, s, ci) == Some(true);
        }
        // Walks up to the root `""`, which may carry its own setting too.
        let mut o = ordner;
        loop {
            if let Some(an) = self.schalter_wert(o, s, ci) {
                return an;
            }
            if o.is_empty() {
                return s.standard();
            }
            o = o.rsplit_once('/').map_or("", |(eltern, _)| eltern);
        }
    }

    fn gilt(&self, ordner: &str, s: Schalter) -> bool {
        self.gilt_mit(ordner, s, cfg!(windows))
    }
}

/// A relative, `/`-separated path inside a Datei-Vault: no `..`, no hidden parts, no backslash.
pub(crate) fn pruefe_pfad(pfad: &str) -> Result<()> {
    let laufwerk =
        pfad.len() >= 2 && pfad.as_bytes()[0].is_ascii_alphabetic() && pfad.as_bytes()[1] == b':';
    let ok = !pfad.is_empty()
        && !laufwerk
        && !pfad.contains('\\')
        && !pfad.contains('\0')
        && pfad
            .split('/')
            .all(|teil| !teil.is_empty() && !teil.starts_with('.'));
    if ok {
        Ok(())
    } else {
        Err(abgelehnt(format!(
            "ungültiger Pfad {pfad:?}: relativ, mit / getrennt, ohne .. und ohne versteckte Teile"
        )))
    }
}

/// Like [`pruefe_pfad`], but `""` (the top level of the Datei-Vault) is allowed.
pub(crate) fn pruefe_ordner(ordner: &str) -> Result<()> {
    if ordner.is_empty() {
        Ok(())
    } else {
        pruefe_pfad(ordner)
    }
}

fn lokal(v: &Vault) -> PathBuf {
    v.path(LOCAL_DIR).join(LOKAL)
}

/// Joins a `/`-separated relative path onto `basis` component by component so Windows never
/// receives mixed separators (which fail inside `\\?\` verbatim paths).
fn pfad_unter(basis: &Path, rel: &str) -> PathBuf {
    let mut out = basis.to_path_buf();
    for seg in rel.split('/').filter(|s| !s.is_empty()) {
        out.push(seg);
    }
    out
}

/// Where the Datei-Vault lies on this device.
pub(crate) fn wurzel(v: &Vault, vault: Id) -> Result<PathBuf> {
    read_json_object(&lokal(v))
        .get(&vault.to_string())
        .and_then(Value::as_str)
        .map(|s| ohne_verbatim(Path::new(s)))
        .ok_or_else(|| {
            abgelehnt(format!(
                "Datei-Vault {vault} ist auf diesem Gerät nicht eingerichtet"
            ))
        })
}

fn merke_wurzel(v: &Vault, vault: Id, pfad: Option<&Path>) -> Result<()> {
    let mut karte = read_json_object(&lokal(v));
    match pfad {
        Some(p) => karte.insert(vault.to_string(), p.to_string_lossy().into_owned().into()),
        None => karte.remove(&vault.to_string()),
    };
    write_json(&lokal(v), &karte)
}

/// Makes `ordner` a Datei-Vault, or recognises it by its [`ERKENNUNG`] file (second device).
/// Writes the recognition file only if there is none; an unreadable one is never replaced.
pub fn einrichten(v: &Vault, ordner: &Path) -> Result<Eingerichtet> {
    v.device()?.ok_or(Error::NoDevice)?;
    let ordner = ohne_verbatim(&std::fs::canonicalize(ordner).map_err(io(ordner))?);
    if !ordner.is_dir() {
        return Err(abgelehnt(format!("{} ist kein Ordner", ordner.display())));
    }
    let datei = ordner.join(ERKENNUNG);
    let id = match std::fs::read_to_string(&datei) {
        Ok(t) => {
            let e: Erkennung = serde_json::from_str(&t).map_err(|e| {
                abgelehnt(format!(
                    "{} ist unlesbar ({e}), bitte von Hand reparieren",
                    datei.display()
                ))
            })?;
            if e.schema > SCHEMA {
                return Err(Error::SchemaTooNew {
                    found: e.schema,
                    supported: SCHEMA,
                });
            }
            e.id
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let neu = Erkennung {
                id: Id::new(),
                schema: SCHEMA,
            };
            let mut t = serde_json::to_string_pretty(&neu)?;
            t.push('\n');
            write_atomic_new(&datei, t.as_bytes())?;
            neu.id
        }
        Err(e) => return Err(io(datei)(e)),
    };
    let schon_bekannt = aktive(&ereignisse(v)?.events).contains_key(&id);
    if !schon_bekannt {
        let name = ordner
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        anhaengen(
            v,
            vec![ereignis(
                json!({"art": "vault_hinzugefuegt", "vault": id.to_string(), "name": name}),
            )],
        )?;
    }
    merke_wurzel(v, id, Some(&ordner))?;
    Ok(Eingerichtet { id, schon_bekannt })
}

/// Takes a Datei-Vault out of the app. Deletes nothing: files, recognition file and memory stay.
pub fn entfernen(v: &Vault, vault: Id) -> Result<()> {
    if aktive(&ereignisse(v)?.events).contains_key(&vault) {
        anhaengen(
            v,
            vec![ereignis(
                json!({"art": "vault_entfernt", "vault": vault.to_string()}),
            )],
        )?;
    }
    merke_wurzel(v, vault, None)
}

fn vaults_aus(v: &Vault, events: &[Event]) -> Vec<DateiVault> {
    let karte = read_json_object(&lokal(v));
    aktive(events)
        .into_iter()
        .map(|(id, name)| DateiVault {
            id,
            name,
            pfad: karte
                .get(&id.to_string())
                .and_then(Value::as_str)
                .map(|s| ohne_verbatim(Path::new(s)).to_string_lossy().into_owned()),
        })
        .collect()
}

/// All active Datei-Vaults, side by side.
pub fn vaults(v: &Vault) -> Result<Vec<DateiVault>> {
    Ok(vaults_aus(v, &ereignisse(v)?.events))
}

/// Errors on a single entry or subfolder during scanning that should not abort the whole vault
/// (missing during concurrent sync, Windows system folders like `System Volume Information`, or
/// Windows sharing violations on files held by another program).
fn ueberspringbarer_scan_fehler(e: &std::io::Error) -> bool {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    const ERROR_LOCK_VIOLATION: i32 = 33;
    matches!(
        e.kind(),
        std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied
    ) || (cfg!(windows)
        && matches!(
            e.raw_os_error(),
            Some(ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION)
        ))
}

type Gefunden = (Vec<(String, u64, i64)>, Vec<String>);

/// Single-pass Explorer snapshot of a Datei-Vault: known files (with `da` from the same
/// directory walk), all folders on disk, active top-level Cortices, and folders where the tutor
/// may move files.
#[derive(Debug, Clone, PartialEq)]
pub struct BaumDaten {
    pub dateien: Vec<Datei>,
    pub ordner: Vec<String>,
    pub cortex: Vec<String>,
    pub verschieben: Vec<String>,
}

/// Walks `wurzel` (or `wurzel/unter`) once without following symlinks, returning all sorted
/// relative folder paths and invoking `bei_datei` for each regular file.
fn ordner_und_dateien(
    wurzel: &Path,
    unter: Option<&str>,
    mut bei_datei: impl FnMut(String, &std::fs::DirEntry),
) -> Result<Vec<String>> {
    let mut ordner = Vec::new();
    let start = match unter {
        Some(o) => (pfad_unter(wurzel, o), o.to_string()),
        None => (wurzel.to_path_buf(), String::new()),
    };
    let mut offen = vec![start];
    while let Some((dir, rel)) = offen.pop() {
        let liste = match std::fs::read_dir(&dir) {
            Err(e) if !rel.is_empty() && ueberspringbarer_scan_fehler(&e) => continue,
            r => r.map_err(io(&dir))?,
        };
        if !rel.is_empty() && unter != Some(rel.as_str()) {
            ordner.push(rel.clone());
        }
        for entry in liste {
            let entry = match entry {
                Err(e) if ueberspringbarer_scan_fehler(&e) => continue,
                r => r.map_err(io(&dir))?,
            };
            // shortcut: names that are not UTF-8 are skipped, upgrade if Windows or Android bring any.
            let Some(name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            // `.partial`: a file rclone bisync is still writing, renamed once it is complete.
            if name.starts_with('.') || name.ends_with(".partial") {
                continue;
            }
            let pfad = if rel.is_empty() {
                name
            } else {
                format!("{rel}/{name}")
            };
            // `file_type` does not follow symlinks, so a link loop cannot trap the scan.
            let typ = match entry.file_type() {
                Err(e) if ueberspringbarer_scan_fehler(&e) => continue,
                r => r.map_err(io(entry.path()))?,
            };
            if typ.is_dir() {
                offen.push((entry.path(), pfad));
            } else if typ.is_file() {
                bei_datei(pfad, &entry);
            }
        }
    }
    ordner.sort();
    Ok(ordner)
}

/// Collects `dateien`, `ordner`, `cortex`, and `verschieben` in one `Stand` lookup and one
/// directory walk (no per-file `stat` or per-folder `schalter` replays).
pub fn baum_daten(v: &Vault, vault: Id) -> Result<BaumDaten> {
    let wurzel = wurzel(v, vault)?;
    let s = stand_von(v, vault)?;
    let mut auf_platte = HashSet::new();
    let ordner = ordner_und_dateien(&wurzel, None, |pfad, _| {
        auf_platte.insert(pfad);
    })?;
    let mut cortex = Vec::new();
    let mut verschieben = Vec::new();
    for o in std::iter::once("").chain(ordner.iter().map(String::as_str)) {
        if !o.is_empty() && !o.contains('/') && s.gilt(o, Schalter::Cortex) {
            cortex.push(o.to_string());
        }
        if s.gilt(o, Schalter::Verschieben) {
            verschieben.push(o.to_string());
        }
    }
    let dateien = s
        .nach_pfad()
        .iter()
        .map(|(pfad, &id)| {
            let d = &s.dateien[&id];
            Datei {
                kennung: id,
                pfad: pfad.clone(),
                art: d.art.clone(),
                cortex: d.cortex.clone(),
                herkunft: d.herkunft.clone(),
                da: auf_platte.contains(pfad.as_str()),
            }
        })
        .collect();
    Ok(BaumDaten {
        dateien,
        ordner,
        cortex,
        verschieben,
    })
}

/// Path, size and modification time (s) of every file below `wurzel` (or `wurzel/unter`), and
/// every folder; contents are never read. Lists first and stats after, so `melde(done, files)`
/// knows the total.
fn gefundene(
    wurzel: &Path,
    unter: Option<&str>,
    melde: &mut dyn FnMut(usize, usize),
    mit_dateien: bool,
) -> Result<Gefunden> {
    let mut dateien = Vec::new();
    let ordner = ordner_und_dateien(wurzel, unter, |pfad, entry| {
        if mit_dateien {
            dateien.push((pfad, entry.path()));
        }
    })?;
    let mut out = Vec::new();
    if mit_dateien {
        let gesamt = dateien.len();
        melde(0, gesamt);
        out.reserve(gesamt);
        for (i, (pfad, ort)) in dateien.into_iter().enumerate() {
            // Gone or locked between listing and reading (a sync or Windows program): the next scan sees it.
            // `symlink_metadata` as `DirEntry::metadata` did: never follows a link.
            match std::fs::symlink_metadata(&ort) {
                Err(e) if ueberspringbarer_scan_fehler(&e) => {}
                r => {
                    let m = r.map_err(io(&ort))?;
                    let geaendert = m
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map_or(0, |d| d.as_secs() as i64);
                    out.push((pfad, m.len(), geaendert));
                }
            }
            melde(i + 1, gesamt);
        }
        out.sort();
    }
    Ok((out, ordner))
}

/// Reads the folder of a Datei-Vault and records what is new or moved.
pub fn einlesen(v: &Vault, vault: Id) -> Result<Einlesen> {
    einlesen_mit(v, vault, &mut |_, _| {})
}

/// [`einlesen`] that reports `(files read, files on disk)` while it reads, for the band of the app.
pub fn einlesen_mit(v: &Vault, vault: Id, melde: &mut dyn FnMut(usize, usize)) -> Result<Einlesen> {
    einlesen_gefiltert(v, vault, None, melde)
}

/// Like [`einlesen`], limited to one folder (`ordner/…`) so callers avoid scanning the whole vault.
pub(crate) fn einlesen_im_ordner(v: &Vault, vault: Id, ordner: &str) -> Result<Einlesen> {
    einlesen_gefiltert(v, vault, Some(ordner), &mut |_, _| {})
}

/// Minimum byte size for matching a cloud rename/move without a tight mtime window.
const MIN_GROESSE_OHNE_ZEIT: u64 = 4096;

fn datei_name(pfad: &str) -> &str {
    pfad.rsplit_once('/').map_or(pfad, |(_, n)| n)
}

fn datei_endung(pfad: &str) -> &str {
    datei_name(pfad).rsplit_once('.').map_or("", |(_, e)| e)
}

/// Fallback match when a cloud sync updates `mtime` on rename or move while byte size stays equal.
fn passt_umbenennung(
    alt_pfad: &str,
    alt_zeit: i64,
    neu_pfad: &str,
    neu_zeit: i64,
    groesse: u64,
) -> bool {
    if ist_google_dokument(alt_pfad)
        || ist_google_dokument(neu_pfad)
        || !datei_endung(alt_pfad).eq_ignore_ascii_case(datei_endung(neu_pfad))
    {
        return false;
    }
    alt_zeit.abs_diff(neu_zeit) <= 2
        || (groesse >= MIN_GROESSE_OHNE_ZEIT
            && (ordner_teil(alt_pfad) == ordner_teil(neu_pfad)
                || datei_name(alt_pfad) == datei_name(neu_pfad)))
}

fn verschiebung_merken(
    events: &mut Vec<Event>,
    wurzel: &Path,
    vault: Id,
    id: Id,
    d: &Eintrag,
    pfad: &str,
    (groesse, geaendert): (u64, i64),
) {
    crate::datei_cache::ungueltig(&pfad_unter(wurzel, &d.pfad));
    crate::datei_cache::ungueltig(&pfad_unter(wurzel, pfad));
    events.push(ereignis(
        json!({"art": "datei_verschoben", "vault": vault.to_string(),
        "datei": id.to_string(), "von": d.pfad, "nach": pfad}),
    ));
    if (d.groesse, d.geaendert) != (groesse, geaendert) {
        events.push(ereignis(
            json!({"art": "datei_geaendert", "vault": vault.to_string(),
            "datei": id.to_string(), "groesse": groesse, "geaendert": geaendert}),
        ));
    }
}

fn einlesen_gefiltert(
    v: &Vault,
    vault: Id,
    ordner: Option<&str>,
    melde: &mut dyn FnMut(usize, usize),
) -> Result<Einlesen> {
    let wurzel = wurzel(v, vault)?;
    let unter = ordner
        .map(|o| o.trim_matches('/'))
        .filter(|o| !o.is_empty());
    let s = stand_von(v, vault)?;
    let (gefunden, _) = gefundene(&wurzel, unter, melde, true)?;
    let bekannt = s.nach_pfad();
    let praefix = unter.map(|o| format!("{o}/"));
    let da: HashSet<&str> = gefunden.iter().map(|(p, _, _)| p.as_str()).collect();
    let mut fehlend: HashMap<(u64, i64), Vec<Id>> = HashMap::new();
    for (id, d) in &s.dateien {
        if praefix.as_deref().is_some_and(|p| !d.pfad.starts_with(p)) {
            continue;
        }
        if !da.contains(d.pfad.as_str()) {
            fehlend
                .entry((d.groesse, d.geaendert))
                .or_default()
                .push(*id);
        }
    }
    let mut events = Vec::new();
    let mut neu = Vec::new();
    let mut verschoben = 0;
    let mut offen_neu = Vec::new();
    for (pfad, groesse, geaendert) in &gefunden {
        if let Some(id) = bekannt.get(pfad.as_str()) {
            // Keeps size and time current, else a later rename by hand is not recognised.
            let d = &s.dateien[id];
            if (d.groesse, d.geaendert) != (*groesse, *geaendert) {
                crate::datei_cache::ungueltig(&pfad_unter(&wurzel, pfad));
                events.push(ereignis(
                    json!({"art": "datei_geaendert", "vault": vault.to_string(),
                    "datei": id.to_string(), "groesse": groesse, "geaendert": geaendert}),
                ));
            }
            continue;
        }
        let schluessel = (*groesse, *geaendert);
        if let Some([id]) = fehlend.get(&schluessel).map(Vec::as_slice) {
            verschiebung_merken(
                &mut events,
                &wurzel,
                vault,
                *id,
                &s.dateien[id],
                pfad,
                (*groesse, *geaendert),
            );
            fehlend.remove(&schluessel);
            verschoben += 1;
            continue;
        }
        offen_neu.push((pfad.as_str(), *groesse, *geaendert));
    }
    // Pass 2: unique 1-to-1 fallback for non-empty, non-Google-Doc files whose mtime drifted during cloud sync.
    let mut fehlend_groesse: HashMap<u64, Vec<Id>> = HashMap::new();
    if !offen_neu.is_empty() && !fehlend.is_empty() {
        for (&(g, _), ids) in &fehlend {
            if g > 0 {
                for &id in ids {
                    if !ist_google_dokument(&s.dateien[&id].pfad) {
                        fehlend_groesse.entry(g).or_default().push(id);
                    }
                }
            }
        }
    }
    let kandidaten: Vec<Vec<Id>> = offen_neu
        .iter()
        .map(|&(pfad, groesse, geaendert)| {
            let Some(ids) = fehlend_groesse.get(&groesse) else {
                return Vec::new();
            };
            ids.iter()
                .copied()
                .filter(|id| {
                    let d = &s.dateien[id];
                    passt_umbenennung(&d.pfad, d.geaendert, pfad, geaendert, groesse)
                })
                .collect()
        })
        .collect();
    let mut treffer_je_id: HashMap<Id, usize> = HashMap::new();
    for ks in &kandidaten {
        for &id in ks {
            *treffer_je_id.entry(id).or_default() += 1;
        }
    }
    for ((pfad, groesse, geaendert), ks) in offen_neu.into_iter().zip(kandidaten) {
        if let [id] = ks.as_slice() {
            if treffer_je_id.get(id) == Some(&1) {
                verschiebung_merken(
                    &mut events,
                    &wurzel,
                    vault,
                    *id,
                    &s.dateien[id],
                    pfad,
                    (groesse, geaendert),
                );
                verschoben += 1;
                continue;
            }
        }
        let abgeleitet = Id::from_parts(
            0,
            crate::learnharness::fnv1a_128(format!("{vault}/{pfad}/{groesse}").as_bytes()),
        );
        let id = if s.dateien.contains_key(&abgeleitet) || neu.contains(&abgeleitet) {
            Id::new()
        } else {
            abgeleitet
        };
        events.push(ereignis(
            json!({"art": "datei_neu", "vault": vault.to_string(),
            "datei": id.to_string(), "pfad": pfad, "groesse": groesse, "geaendert": geaendert}),
        ));
        neu.push(id);
    }
    if !events.is_empty() {
        anhaengen(v, events)?;
    }
    Ok(Einlesen {
        gesamt: gefunden.len(),
        neu,
        verschoben,
    })
}

/// Every file the memory knows, sorted by path, with `da: false` for "kommt noch".
pub fn dateien(v: &Vault, vault: Id) -> Result<Vec<Datei>> {
    dateien_gefiltert(v, vault, None)
}

/// Every file recorded in `dateien/` for `vault` without requiring a local folder link (`da: false`).
pub(crate) fn bekannte_dateien(v: &Vault, vault: Id) -> Result<Vec<Datei>> {
    let s = stand_von(v, vault)?;
    Ok(s.nach_pfad()
        .iter()
        .map(|(pfad, &id)| {
            let d = &s.dateien[&id];
            Datei {
                kennung: id,
                pfad: pfad.clone(),
                art: d.art.clone(),
                cortex: d.cortex.clone(),
                herkunft: d.herkunft.clone(),
                da: false,
            }
        })
        .collect())
}

/// Like [`dateien`], limited to one folder (`ordner/…`) so callers avoid `stat`ing the whole vault.
pub(crate) fn dateien_im_ordner(v: &Vault, vault: Id, ordner: &str) -> Result<Vec<Datei>> {
    dateien_gefiltert(v, vault, Some(ordner))
}

/// Looks up one file by its fixed ID across local Datei-Vaults with one log read and one `stat`.
pub fn datei_nach_kennung(v: &Vault, kennung: Id) -> Result<Option<(Id, Datei)>> {
    let log = ereignisse(v)?;
    for dv in vaults_aus(v, &log.events) {
        let Some(ref pfad) = dv.pfad else {
            continue;
        };
        let s = stand_aus(&log, dv.id);
        let Some(d) = s.dateien.get(&kennung) else {
            continue;
        };
        if s.nach_pfad().get(d.pfad.as_str()) != Some(&kennung) {
            continue;
        }
        return Ok(Some((
            dv.id,
            Datei {
                kennung,
                pfad: d.pfad.clone(),
                art: d.art.clone(),
                cortex: d.cortex.clone(),
                herkunft: d.herkunft.clone(),
                da: pfad_unter(Path::new(pfad), &d.pfad).is_file(),
            },
        )));
    }
    Ok(None)
}

/// Lists known files on this device from one log read without walking directories or reading
/// per-folder switches. When `endungen` is set, only matching files present on disk are returned.
pub fn dateien_auf_geraet(
    v: &Vault,
    vault: Option<Id>,
    cortex: Option<&str>,
    endungen: Option<&[&str]>,
) -> Result<Vec<(Id, Datei)>> {
    let log = ereignisse(v)?;
    let praefix = cortex.filter(|c| !c.is_empty()).map(|c| format!("{c}/"));
    let mut out = Vec::new();
    let mut vaults_mit_treffern = 0usize;
    for dv in vaults_aus(v, &log.events) {
        if vault.is_some_and(|id| id != dv.id) {
            continue;
        }
        let Some(ref pfad) = dv.pfad else {
            continue;
        };
        let wurzel = Path::new(pfad);
        let s = stand_aus(&log, dv.id);
        let vorher = out.len();
        for (datei_pfad, &id) in s.nach_pfad() {
            let d = &s.dateien[&id];
            if let Some(c) = cortex.filter(|c| !c.is_empty()) {
                let passt_cortex = d.cortex.as_deref() == Some(c)
                    || praefix
                        .as_deref()
                        .is_some_and(|p| datei_pfad.starts_with(p));
                if !passt_cortex {
                    continue;
                }
            }
            if let Some(erlaubt) = endungen {
                let endung = datei_pfad.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
                if !erlaubt.iter().any(|e| endung.eq_ignore_ascii_case(e)) {
                    continue;
                }
            }
            let da = pfad_unter(wurzel, datei_pfad).is_file();
            if endungen.is_some() && !da {
                continue;
            }
            out.push((
                dv.id,
                Datei {
                    kennung: id,
                    pfad: datei_pfad.clone(),
                    art: d.art.clone(),
                    cortex: d.cortex.clone(),
                    herkunft: d.herkunft.clone(),
                    da,
                },
            ));
        }
        if out.len() > vorher {
            vaults_mit_treffern += 1;
        }
    }
    if vaults_mit_treffern > 1 {
        out.sort_by(|a, b| a.1.pfad.cmp(&b.1.pfad));
    }
    Ok(out)
}

#[cfg(test)]
thread_local! {
    /// Files [`dateien`] looked up on disk in this thread, for tests of paths that must not.
    pub(crate) static GEPRUEFT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    /// Paths [`normalisiere_pfad`] resolved on disk in this thread, likewise.
    pub(crate) static AUFGELOEST: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    /// `.md` files [`rueckverweise`] had to read (backlink-cache misses) in this thread.
    pub(crate) static RUECKVERWEIS_GELESEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn dateien_gefiltert(v: &Vault, vault: Id, ordner: Option<&str>) -> Result<Vec<Datei>> {
    let wurzel = wurzel(v, vault)?;
    let s = stand_von(v, vault)?;
    let praefix = ordner
        .map(|o| o.trim_matches('/'))
        .filter(|o| !o.is_empty())
        .map(|o| format!("{o}/"));
    let baue = |(pfad, &id): (&String, &Id)| {
        let d = &s.dateien[&id];
        Datei {
            kennung: id,
            pfad: pfad.clone(),
            art: d.art.clone(),
            cortex: d.cortex.clone(),
            herkunft: d.herkunft.clone(),
            da: {
                #[cfg(test)]
                GEPRUEFT.with(|n| n.set(n.get() + 1));
                pfad_unter(&wurzel, pfad).is_file()
            },
        }
    };
    let out: Vec<Datei> = match praefix.as_deref() {
        Some(p) => s
            .nach_pfad()
            .range::<str, _>((std::ops::Bound::Included(p), std::ops::Bound::Unbounded))
            .take_while(|(pfad, _)| pfad.starts_with(p))
            .map(baue)
            .collect(),
        None => s.nach_pfad().iter().map(baue).collect(),
    };
    Ok(out)
}

/// Strips Windows verbatim prefixes (`\\?\` and `\\?\UNC\`) so canonicalized and regular paths
/// match on Windows, and resolves `.`/`..` lexically when a path cannot be canonicalized.
pub(crate) fn normalisiere_pfad(pfad: &Path) -> PathBuf {
    #[cfg(test)]
    AUFGELOEST.with(|n| n.set(n.get() + 1));
    let aufgeloest = pfad.canonicalize().unwrap_or_else(|_| {
        let mut out = PathBuf::new();
        for c in pfad.components() {
            match c {
                std::path::Component::CurDir => {}
                std::path::Component::ParentDir => {
                    if !out.pop() {
                        out.push(c);
                    }
                }
                _ => out.push(c),
            }
        }
        out
    });
    ohne_verbatim(&aufgeloest)
}

fn ohne_verbatim(pfad: &Path) -> PathBuf {
    let Some(s) = pfad.to_str() else {
        return pfad.to_path_buf();
    };
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{unc}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        pfad.to_path_buf()
    }
}

/// Case-insensitive prefix check for Windows paths (including drive roots like `C:\`).
#[cfg(any(windows, test))]
fn unter_wurzel_ci(datei: &str, wurzel: &str) -> Option<String> {
    let d_norm = datei.replace('\\', "/");
    let w_norm = wurzel.replace('\\', "/");
    let w_trim = w_norm.trim_end_matches('/');
    let d_low = d_norm.to_ascii_lowercase();
    let w_low = w_trim.to_ascii_lowercase();
    let rest = d_low.strip_prefix(&w_low)?;
    if rest.is_empty() {
        return Some(String::new());
    }
    if !rest.starts_with('/') {
        return None;
    }
    let rel = if d_norm.len() == d_low.len() && d_norm.is_char_boundary(w_low.len() + 1) {
        &d_norm[w_low.len() + 1..]
    } else {
        &rest[1..]
    };
    Some(rel.to_string())
}

fn unter_wurzel(datei: &Path, wurzel: &Path) -> Option<PathBuf> {
    if let Ok(rel) = datei.strip_prefix(wurzel) {
        return Some(rel.to_path_buf());
    }
    #[cfg(windows)]
    {
        return unter_wurzel_ci(&datei.to_string_lossy(), &wurzel.to_string_lossy())
            .map(PathBuf::from);
    }
    #[cfg(not(windows))]
    None
}

/// Whether the tutor may read a file, by its resolved path: no only below a folder of a
/// Datei-Vault whose switch „lesen“ is off. Reads the memory once for many files.
pub fn tutor_darf(v: &Vault) -> Result<impl Fn(&Path) -> bool> {
    let darf = tutor_darf_aufgeloest(v)?;
    Ok(move |datei: &Path| darf(&normalisiere_pfad(datei)))
}

/// [`tutor_darf`] for paths that already come from [`normalisiere_pfad`]. Any other path could
/// lead into a locked folder unseen (`..`, symbolic link).
pub(crate) fn tutor_darf_aufgeloest(v: &Vault) -> Result<impl Fn(&Path) -> bool> {
    let events = ereignisse(v)?;
    let wurzeln: Vec<(PathBuf, Arc<Stand>)> = vaults(v)?
        .into_iter()
        .filter_map(|d| {
            let roh = d.pfad?;
            Some((normalisiere_pfad(Path::new(&roh)), stand_aus(&events, d.id)))
        })
        .collect();
    Ok(move |echt: &Path| {
        wurzeln.iter().all(|(w, s)| {
            let Some(rel) = unter_wurzel(echt, w) else {
                return true;
            };
            let ordner = rel.parent().unwrap_or_else(|| Path::new(""));
            let ordner: Vec<_> = ordner.iter().map(|t| t.to_string_lossy()).collect();
            s.gilt(&ordner.join("/"), Schalter::Lesen)
        })
    })
}

/// Whether the tutor may read files in a folder (relative path) of `vault`; replays the logs
/// once for all folders instead of once per call like [`schalter`].
pub fn lesen_erlaubt(v: &Vault, vault: Id) -> Result<impl Fn(&str) -> bool> {
    let s = stand_von(v, vault)?;
    Ok(move |ordner: &str| s.gilt(ordner, Schalter::Lesen))
}

/// The switches that apply to `ordner` (relative path).
pub fn schalter(v: &Vault, vault: Id, ordner: &str) -> Result<OrdnerSchalter> {
    pruefe_ordner(ordner)?;
    let s = stand_von(v, vault)?;
    Ok(OrdnerSchalter {
        cortex: s.gilt(ordner, Schalter::Cortex),
        lesen: s.gilt(ordner, Schalter::Lesen),
        ablegen: s.gilt(ordner, Schalter::Ablegen),
        verschieben: s.gilt(ordner, Schalter::Verschieben),
    })
}

/// Sets one switch of a folder. Cortex only on top-level folders; switching it on creates
/// [`CORTEX_ORDNER`] there, switching it off deletes nothing.
pub fn schalter_setzen(
    v: &Vault,
    vault: Id,
    ordner: &str,
    schalter: Schalter,
    an: bool,
) -> Result<()> {
    pruefe_ordner(ordner)?;
    let dir = pruefe_ohne_symlinks(&wurzel(v, vault)?, ordner)?;
    if !dir.is_dir() {
        return Err(abgelehnt(format!("Ordner {ordner:?} gibt es nicht")));
    }
    if schalter == Schalter::Cortex && (ordner.is_empty() || ordner.contains('/')) {
        return Err(abgelehnt("Cortex geht nur für Ordner der obersten Ebene"));
    }
    if schalter == Schalter::Cortex && an {
        for name in CORTEX_ORDNER {
            let unter = pruefe_ohne_symlinks(&dir, name)?;
            std::fs::create_dir_all(&unter).map_err(io(&unter))?;
        }
    }
    anhaengen(
        v,
        vec![ereignis(
            json!({"art": "ordner_schalter", "vault": vault.to_string(),
            "ordner": ordner, "schalter": schalter.name(), "an": an}),
        )],
    )
}

/// Recognised words, checked in this order on the file name, then on its folders.
/// shortcut: plain word parts, no learning from earlier choices; upgrade if proposals miss often.
const WOERTER: &[(&str, &[&str])] = &[
    (
        "altpruefung",
        &["altpruefung", "altklausur", "klausur", "pruefung"],
    ),
    (
        "uebungsblatt",
        &[
            "blatt", "uebung", "aufgabe", "exercise", "sheet", "loesung", "solution",
        ],
    ),
    (
        "skript",
        &[
            "skript",
            "script",
            "vorlesung",
            "folien",
            "lecture",
            "slides",
        ],
    ),
    ("buch", &["buch"]),
    ("notiz", &["handschrift", "mitschrift", "notiz"]),
];

pub fn gefaltet(t: &str) -> String {
    t.to_lowercase()
        .replace('ä', "ae")
        .replace('ö', "oe")
        .replace('ü', "ue")
        .replace('ß', "ss")
}

fn art_aus(text: &str) -> Option<&'static str> {
    let text = gefaltet(text);
    WOERTER
        .iter()
        .find(|(_, w)| w.iter().any(|w| text.contains(w)))
        .map(|(art, _)| *art)
}

/// `name` stands in `text` as a whole word (not inside `WT3` for `T3`).
fn als_wort(text: &str, name: &str) -> bool {
    let rand = |c: Option<char>| !c.is_some_and(char::is_alphanumeric);
    text.match_indices(name)
        .any(|(i, _)| rand(text[..i].chars().last()) && rand(text[i + name.len()..].chars().next()))
}

/// The rule behind a proposal, from folder and file name only: no AI, no file contents.
/// Kind: one of [`APP_ARTEN`] below its folder of [`CORTEX_ORDNER`] in a Cortex, else a word of
/// [`WOERTER`] in the file name, else in its folders, else by extension.
/// Cortex: the top-level folder if it is one, else the one Cortex whose name is a word of the path.
pub fn vorschlagen(pfad: &str, cortexe: &[&str]) -> (&'static str, Option<String>) {
    let (ordner, name) = pfad.rsplit_once('/').unwrap_or(("", pfad));
    let (stamm, endung) = name.rsplit_once('.').unwrap_or((name, ""));
    let mut teile = pfad.split('/');
    let oben = teile.next().unwrap_or_default();
    let im_cortex = teile
        .next()
        .filter(|_| cortexe.contains(&oben) && ordner.contains('/'));
    let app_art = CORTEX_ORDNER
        .iter()
        .position(|o| im_cortex.is_some_and(|t| t.eq_ignore_ascii_case(o)))
        .map(|i| APP_ARTEN[i])
        // A new card lies beside the whiteboards as a Markdown file (0.8.9): not a whiteboard.
        .filter(|a| *a != "whiteboard" || !endung.eq_ignore_ascii_case("md"));
    let art = app_art
        .or_else(|| art_aus(stamm))
        .or_else(|| art_aus(ordner))
        .unwrap_or(match endung.to_lowercase().as_str() {
            "md" | "txt" => "notiz",
            _ => "sonstiges",
        });
    let klein = pfad.to_lowercase();
    let im_pfad: Vec<_> = cortexe
        .iter()
        .filter(|c| als_wort(&klein, &c.to_lowercase()))
        .collect();
    let cortex = if cortexe.contains(&oben) {
        Some(oben.to_string())
    } else if let [c] = im_pfad.as_slice() {
        Some(c.to_string())
    } else {
        None
    };
    (art, cortex)
}

/// A Markdown file right in `Whiteboards/` of a Cortex: a new card of a whiteboard (0.8.9). It gets
/// its proposal only once the learner renamed it („wenn ich sie umbenenne, wird sie einsortiert“).
fn neue_karte(pfad: &str, cortexe: &[&str]) -> bool {
    let teile: Vec<&str> = pfad.split('/').collect();
    matches!(teile[..], [c, o, name] if cortexe.contains(&c)
        && o.eq_ignore_ascii_case(CORTEX_ORDNER[0])
        && name.to_lowercase().ends_with(".md"))
}

/// A file the app proposes to file: what [`vorschlagen`] says.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Vorschlag.ts"))]
pub struct Vorschlag {
    pub vault: Id,
    pub kennung: Id,
    pub pfad: String,
    pub art: String,
    pub cortex: Option<String>,
}

impl Stand {
    fn cortexe(&self) -> Vec<&str> {
        self.cortexe_mit(cfg!(windows))
    }

    fn cortexe_mit(&self, ci: bool) -> Vec<&str> {
        let mut out: Vec<&str> = if ci {
            let mut aktuell: HashMap<String, (usize, &str, bool)> = HashMap::new();
            for ((o, s), &(idx, an)) in &self.schalter {
                if *s != Schalter::Cortex {
                    continue;
                }
                let k = o.to_lowercase();
                if aktuell.get(&k).is_none_or(|(alt, ..)| idx > *alt) {
                    aktuell.insert(k, (idx, o.as_str(), an));
                }
            }
            aktuell
                .into_values()
                .filter_map(|(_, o, an)| an.then_some(o))
                .collect()
        } else {
            self.schalter
                .iter()
                .filter(|((_, s), (_, an))| *s == Schalter::Cortex && *an)
                .map(|((o, _), _)| o.as_str())
                .collect()
        };
        out.sort();
        out
    }
}

/// The Cortex a file belongs to: the active one whose folder it lies in, else the one it was filed to.
pub(crate) fn cortex_von(cortexe: &[String], d: &Datei) -> Option<String> {
    cortexe
        .iter()
        .find(|c| d.pfad.starts_with(&format!("{c}/")))
        .or_else(|| d.cortex.as_ref().filter(|c| cortexe.contains(c)))
        .cloned()
}

/// The active cortexe of a Datei-Vault.
pub fn cortexe(v: &Vault, vault: Id) -> Result<Vec<String>> {
    let s = stand_von(v, vault)?;
    Ok(s.cortexe().into_iter().map(str::to_string).collect())
}

impl Stand {
    /// Proposals for `kennungen`. For a path that names no Cortex: the one Cortex of filed files
    /// whose name matches without digits (`Blatt 4.pdf` for `Blatt 5.pdf`).
    fn vorschlaege(&self, vault: Id, kennungen: impl IntoIterator<Item = Id>) -> Vec<Vorschlag> {
        let muster = |p: &str| {
            let name = p.rsplit('/').next().unwrap_or(p);
            name.replace(|c: char| c.is_ascii_digit(), "")
        };
        let cortexe = self.cortexe();
        // Built once per call: the first sync after setting up reads thousands of files.
        let mut geschwister: HashMap<String, BTreeSet<&str>> = HashMap::new();
        for d in self.dateien.values() {
            if let Some(c) = d.cortex.as_deref().filter(|c| cortexe.contains(c)) {
                geschwister.entry(muster(&d.pfad)).or_default().insert(c);
            }
        }
        kennungen
            .into_iter()
            .filter_map(|kennung| {
                let d = self.dateien.get(&kennung)?;
                if !d.verschoben && neue_karte(&d.pfad, &cortexe) {
                    return None;
                }
                let (art, cortex) = vorschlagen(&d.pfad, &cortexe);
                let cortex = cortex.or_else(|| {
                    let c = geschwister.get(&muster(&d.pfad))?;
                    (c.len() == 1).then(|| c.first().unwrap().to_string())
                });
                Some(Vorschlag {
                    vault,
                    kennung,
                    pfad: d.pfad.clone(),
                    art: art.to_string(),
                    cortex,
                })
            })
            .collect()
    }
}

/// Files on disk that are not filed yet, each with a proposal, sorted by path.
pub fn vorschlaege(v: &Vault, vault: Id) -> Result<Vec<Vorschlag>> {
    let s = stand_von(v, vault)?;
    let offen = dateien(v, vault)?
        .into_iter()
        .filter(|d| d.da && d.art.is_none())
        .map(|d| d.kennung);
    Ok(s.vorschlaege(vault, offen))
}

/// Files a file as the user decided and records whether that was the proposal or a change.
/// A file that got no proposal (filed already, not on disk) records neither.
pub fn vorschlag_uebernehmen(
    v: &Vault,
    vault: Id,
    datei: Id,
    art: &str,
    cortex: Option<&str>,
) -> Result<()> {
    let wurzel = wurzel(v, vault)?;
    let s = stand_von(v, vault)?;
    let offen = s.dateien.get(&datei).is_some_and(|d| {
        d.art.is_none()
            && s.nach_pfad().get(d.pfad.as_str()) == Some(&datei)
            && pfad_unter(&wurzel, &d.pfad).is_file()
    });
    let herkunft = offen
        .then(|| {
            s.vorschlaege(vault, std::iter::once(datei))
                .into_iter()
                .next()
        })
        .flatten()
        .map(|p| {
            if p.art == art && p.cortex.as_deref() == cortex {
                "bestaetigt"
            } else {
                "geaendert"
            }
        });
    einordnen_mit(v, vault, datei, art, cortex, herkunft, None)
}

/// Agrees to every open proposal in the folder `ordner` (its own files, not those of subfolders;
/// `None`: the whole Datei-Vault), one entry per file as with [`vorschlag_uebernehmen`]. Gives how
/// many were filed. The first read of a big folder makes thousands, nobody agrees to them singly.
pub fn alle_zustimmen(v: &Vault, vault: Id, ordner: Option<&str>) -> Result<usize> {
    let events: Vec<Event> = vorschlaege(v, vault)?
        .into_iter()
        .filter(|p| ordner.is_none_or(|o| p.pfad.rsplit_once('/').map_or("", |(e, _)| e) == o))
        .map(|p| {
            ereignis(eingeordnet(
                vault,
                p.kennung,
                &p.art,
                p.cortex.as_deref(),
                Some("bestaetigt"),
            ))
        })
        .collect();
    let n = events.len();
    if n > 0 {
        anhaengen(v, events)?;
    }
    Ok(n)
}

// ---- Abgleich: Drive, memory, folders ----

/// Local settings and last run of [`abgleichen`] on this device (`.lern/`, not in Git).
const ABGLEICH: &str = "abgleich.json";
/// The Linux Drive sync oneshot service (`start` waits for it).
const LINUX_DRIVE_STANDARD: &[&str] = &[
    "systemctl",
    "--user",
    "start",
    "rclone-gdrive-bisync.service",
];
/// Default Google Drive sync command for this platform (`systemctl` only exists on Linux; on
/// Windows/macOS/Android it defaults to empty so OS-synced Drive folders do not fail on startup).
#[cfg(target_os = "linux")]
pub const DRIVE_STANDARD: &[&str] = LINUX_DRIVE_STANDARD;
#[cfg(not(target_os = "linux"))]
pub const DRIVE_STANDARD: &[&str] = &[];

#[derive(Default, Serialize, Deserialize)]
struct AbgleichDatei {
    drive_befehl: Option<Vec<String>>,
    zuletzt: Option<String>,
}

fn abgleich_datei(v: &Vault) -> PathBuf {
    v.path(LOCAL_DIR).join(ABGLEICH)
}

fn abgleich_lesen(v: &Vault) -> AbgleichDatei {
    std::fs::read_to_string(abgleich_datei(v))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn drive_befehl_aus(gespeichert: Option<Vec<String>>, ist_linux: bool) -> Vec<String> {
    match gespeichert {
        // Older versions prefilled the Linux systemd default in Settings › Dateien on Windows too;
        // blurring that field persisted it in `.lern/abgleich.json`. Ignore that stale Linux default.
        Some(b)
            if !ist_linux
                && b.iter()
                    .map(String::as_str)
                    .eq(LINUX_DRIVE_STANDARD.iter().copied()) =>
        {
            Vec::new()
        }
        Some(b) => b,
        None if ist_linux => LINUX_DRIVE_STANDARD
            .iter()
            .map(|t| (*t).to_string())
            .collect(),
        None => Vec::new(),
    }
}

/// The command that syncs Google Drive (program and arguments, no shell); empty: no Drive step.
pub fn drive_befehl(v: &Vault) -> Vec<String> {
    drive_befehl_aus(abgleich_lesen(v).drive_befehl, cfg!(target_os = "linux"))
}

pub fn drive_befehl_setzen(v: &Vault, befehl: &[String]) -> Result<()> {
    let mut d = abgleich_lesen(v);
    d.drive_befehl = Some(befehl.to_vec());
    write_json(&abgleich_datei(v), &d)
}

/// Classified cause of an [`AbgleichFehler`] so the UI can show a plain German reason and next step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbgleichUrsache.ts"))]
#[serde(rename_all = "snake_case")]
pub enum AbgleichUrsache {
    KeinNetz,
    AnmeldungAbgelaufen,
    OrdnerFehlt,
    Zeitueberschreitung,
    Unbekannt,
}

/// A step of [`abgleichen`] that failed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbgleichFehler.ts"))]
pub struct AbgleichFehler {
    /// `drive`, `gedaechtnis`, `einlesen` or `zeit`.
    pub schritt: String,
    /// Raw error text (for expandable details and the app log).
    pub text: String,
    pub ursache: AbgleichUrsache,
    /// Plain German reason (one short sentence, no raw stderr).
    pub grund: String,
    /// Plain German next step for the user.
    pub schritt_danach: String,
}

/// Classifies a raw sync error (`rclone`, `git`, `systemctl`, or folder scan) into a known cause
/// with a plain German sentence and next step.
pub fn fehler_einordnen(schritt: &str, text: &str) -> AbgleichFehler {
    let t = text.to_lowercase();
    let hat = |muster: &[&str]| muster.iter().any(|m| t.contains(m));

    // Timeout before network so `dial tcp ... i/o timeout` is not reported as offline.
    let ursache = if hat(&[
        "timed out",
        "timeout",
        "deadline exceeded",
        "zeitüberschreitung",
        "zeitueberschreitung",
        "operation too slow",
        "low speed",
    ]) {
        AbgleichUrsache::Zeitueberschreitung
    } else if hat(&[
        "invalid_grant",
        "token has been expired",
        "token expired",
        "oauth2: cannot fetch token",
        "couldn't fetch token",
        "failed to refresh token",
        "re-authenticate",
        "rclone config reconnect",
        "unauthenticated",
        "unauthorized",
        "error: 401",
        "error 401",
        "http 401",
        "authentication failed",
        "could not read username",
        "could not read password",
        "terminal prompts disabled",
        "permission denied (publickey)",
        "anmeldung abgelaufen",
        "anmeldung fehlgeschlagen",
    ]) {
        AbgleichUrsache::AnmeldungAbgelaufen
    } else if hat(&[
        "no such host",
        "temporary failure in name resolution",
        "could not resolve host",
        "failed to resolve",
        "name or service not known",
        "network is unreachable",
        "network unreachable",
        "no route to host",
        "connection refused",
        "connection reset",
        "broken pipe",
        "dial tcp",
        "failed to connect",
        "kein netz",
        "keine verbindung",
        "nicht erreichbar",
    ]) {
        AbgleichUrsache::KeinNetz
    } else if !hat(&["shared object", "shared libraries", "unit "])
        && hat(&[
            "directory not found",
            "dir not found",
            "not a directory",
            "no such file or directory",
            "cannot find the path",
            "cannot find the file",
            "angegebenen pfad nicht finden",
            "angegebene datei nicht finden",
            "path does not exist",
            "directory does not exist",
            "ordner fehlt",
            "ordner nicht gefunden",
            "ordner existiert nicht",
            "object not found",
        ])
    {
        AbgleichUrsache::OrdnerFehlt
    } else {
        AbgleichUrsache::Unbekannt
    };

    let (grund, schritt_danach) = match ursache {
        AbgleichUrsache::KeinNetz => (
            "Keine Verbindung zum Internet.",
            "Verbindung prüfen und erneut versuchen.",
        ),
        AbgleichUrsache::AnmeldungAbgelaufen => match schritt {
            "drive" => (
                "Anmeldung bei Google abgelaufen.",
                "In Einstellungen › Dateien neu verbinden.",
            ),
            "gedaechtnis" => (
                "Anmeldung für das Gedächtnis abgelaufen.",
                "In Einstellungen › Daten neu anmelden.",
            ),
            _ => (
                "Anmeldung abgelaufen.",
                "In Einstellungen › Dateien prüfen und erneut versuchen.",
            ),
        },
        AbgleichUrsache::OrdnerFehlt => (
            "Ein eingerichteter Ordner wurde nicht gefunden.",
            "In Einstellungen › Dateien prüfen.",
        ),
        AbgleichUrsache::Zeitueberschreitung => {
            ("Der Abgleich hat zu lange gedauert.", "Erneut versuchen.")
        }
        AbgleichUrsache::Unbekannt => {
            if schritt == "drive" && hat(&["befehl „"]) && hat(&["nicht gefunden"]) {
                (
                    "Der eingestellte Google-Drive-Befehl wurde auf diesem Gerät nicht gefunden.",
                    "In Einstellungen › Dateien prüfen oder das Feld leeren.",
                )
            } else if schritt == "drive" && hat(&["kein google-drive-befehl"]) {
                (
                    "Auf diesem Gerät ist kein Google-Drive-Befehl eingerichtet.",
                    "In Einstellungen › Dateien prüfen oder die Datei direkt über Google Drive laden.",
                )
            } else if schritt == "gedaechtnis" && hat(&["git is not installed"]) {
                (
                    "Git ist auf diesem Gerät nicht installiert.",
                    "Git installieren und die App neu starten.",
                )
            } else if hat(&[
                "sharing violation",
                "lock violation",
                "os error 32",
                "os error 33",
                "anderen prozess verwendet",
                "used by another process",
            ]) {
                (
                    "Eine Datei wird gerade von einem anderen Programm verwendet.",
                    "Kurz warten oder das andere Programm schließen, dann erneut versuchen.",
                )
            } else {
                let g = match schritt {
                    "drive" => "Google Drive konnte nicht abgeglichen werden.",
                    "gedaechtnis" => "Das Gedächtnis konnte nicht abgeglichen werden.",
                    "einlesen" => "Die Ordner konnten nicht eingelesen werden.",
                    _ => "Der Abgleich konnte nicht abgeschlossen werden.",
                };
                (g, "Erneut versuchen oder Details ansehen.")
            }
        }
    };

    AbgleichFehler {
        schritt: schritt.to_string(),
        text: text.to_string(),
        ursache,
        grund: grund.to_string(),
        schritt_danach: schritt_danach.to_string(),
    }
}

/// Result of [`abgleichen`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Abgleich.ts"))]
pub struct Abgleich {
    /// When it ran (RFC 3339).
    pub zeit: String,
    /// Files found for the first time in this run, with proposals.
    pub neu: Vec<Vorschlag>,
    pub fehler: Vec<AbgleichFehler>,
    /// Why the memory step was left out on purpose (unattended run only); not an error.
    pub gedaechtnis_aus: Option<crate::sync::AutoAus>,
    /// How long each step took, for the log: where the time of a slow sync goes.
    pub zeiten: Vec<AbgleichZeit>,
}

/// Milliseconds one step of [`abgleichen`] took (`drive`, `gedaechtnis`, `einlesen`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbgleichZeit.ts"))]
pub struct AbgleichZeit {
    pub schritt: String,
    pub ms: u64,
}

fn drive_abgleichen(befehl: &[String]) -> std::result::Result<(), String> {
    let Some((programm, args)) = befehl.split_first() else {
        return Ok(());
    };
    let out = crate::sync::ohne_konsole(&mut std::process::Command::new(programm))
        .args(args)
        .output()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                format!("Befehl „{programm}“ nicht gefunden")
            } else {
                format!("{programm}: {e}")
            }
        })?;
    if out.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let text = if !stderr.is_empty() { stderr } else { stdout };
    Err(if text.is_empty() {
        format!("{programm} endete mit {}", out.status)
    } else {
        text
    })
}

/// True for Google Drive native document stubs (`.gdoc`, `.gsheet`, `.gslides`).
pub fn ist_google_dokument(pfad: &str) -> bool {
    let klein = pfad.to_ascii_lowercase();
    klein.ends_with(".gdoc") || klein.ends_with(".gsheet") || klein.ends_with(".gslides")
}

/// Maps a `.gdoc`/`.gsheet`/`.gslides` path to its sibling `.pdf` export path.
pub fn google_dokument_pdf_pfad(pfad: &str) -> Option<String> {
    let klein = pfad.to_ascii_lowercase();
    for endung in [".gdoc", ".gsheet", ".gslides"] {
        if klein.ends_with(endung) {
            let stamm = &pfad[..pfad.len() - endung.len()];
            return Some(format!("{stamm}.pdf"));
        }
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RcloneZiel {
    programm: String,
    remote: String,
    lokal: Option<String>,
}

fn ist_rclone_programm(prog: &str) -> bool {
    let name = prog.rsplit(['/', '\\']).next().unwrap_or(prog);
    name.eq_ignore_ascii_case("rclone") || name.eq_ignore_ascii_case("rclone.exe")
}

fn ist_rclone_remote(arg: &str) -> bool {
    let Some((links, rechts)) = arg.split_once(':') else {
        return false;
    };
    if links.is_empty()
        || !links
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return false;
    }
    // Windows drive letters like `C:\Uni` or `C:/Uni` are local paths, not rclone remotes.
    if links.len() == 1
        && links.as_bytes()[0].is_ascii_alphabetic()
        && (rechts.is_empty() || rechts.starts_with('\\') || rechts.starts_with('/'))
    {
        return false;
    }
    true
}

fn rclone_flag_mit_wert(flag: &str) -> bool {
    matches!(
        flag,
        "-f" | "--config"
            | "--backup-dir"
            | "--log-file"
            | "--log-level"
            | "--filter"
            | "--filter-from"
            | "--filters-file"
            | "--exclude"
            | "--exclude-from"
            | "--include"
            | "--include-from"
            | "--files-from"
            | "--workdir"
            | "--compare-dest"
            | "--copy-dest"
            | "--transfers"
            | "--checkers"
            | "--max-size"
            | "--min-size"
            | "--drive-export-formats"
            | "--drive-import-formats"
            | "--drive-root-folder-id"
            | "--tpslimit"
            | "--bwlimit"
            | "--timeout"
            | "--contimeout"
            | "--retries"
            | "--low-level-retries"
    )
}

fn rclone_ziel_aus_befehl(befehl: &[String]) -> Option<RcloneZiel> {
    let programm = befehl.first()?;
    if !ist_rclone_programm(programm) {
        return None;
    }
    let sub = befehl.get(1)?.as_str();
    if !matches!(sub, "bisync" | "sync" | "copy") {
        return None;
    }
    let mut remote = None;
    let mut lokal = None;
    let mut i = 2;
    while i < befehl.len() {
        let arg = &befehl[i];
        if arg.starts_with('-') {
            if !arg.contains('=') && rclone_flag_mit_wert(&arg.to_ascii_lowercase()) {
                i += 2;
            } else {
                i += 1;
            }
            continue;
        }
        if remote.is_none() && ist_rclone_remote(arg) {
            remote = Some(arg.clone());
        } else if lokal.is_none() {
            lokal = Some(arg.clone());
        }
        i += 1;
    }
    Some(RcloneZiel {
        programm: programm.clone(),
        remote: remote?,
        lokal,
    })
}

fn systemd_zeile_teilen(zeile: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut aktuell = String::new();
    let mut in_wort = false;
    let mut zitat: Option<char> = None;
    let mut chars = zeile.chars().peekable();
    while let Some(c) = chars.next() {
        match zitat {
            Some(q) if c == q => zitat = None,
            Some('"') if c == '\\' => {
                if let Some(n) = chars.next() {
                    aktuell.push(n);
                }
            }
            Some(_) => aktuell.push(c),
            None if c == '"' || c == '\'' => {
                zitat = Some(c);
                in_wort = true;
            }
            None if c == '\\' => {
                if let Some(n) = chars.next() {
                    aktuell.push(n);
                    in_wort = true;
                }
            }
            None if c.is_whitespace() => {
                if in_wort {
                    out.push(std::mem::take(&mut aktuell));
                    in_wort = false;
                }
            }
            None => {
                aktuell.push(c);
                in_wort = true;
            }
        }
    }
    if in_wort {
        out.push(aktuell);
    }
    out
}

fn rclone_ziel_aus_systemd_unit(unit_text: &str) -> Option<RcloneZiel> {
    let mut logische_zeilen = Vec::new();
    let mut aktuell = String::new();
    for roh in unit_text.lines() {
        let getrimmt = roh.trim_end();
        if let Some(ohne_bs) = getrimmt.strip_suffix('\\') {
            aktuell.push_str(ohne_bs);
            aktuell.push(' ');
        } else {
            aktuell.push_str(getrimmt);
            logische_zeilen.push(std::mem::take(&mut aktuell));
        }
    }
    if !aktuell.is_empty() {
        logische_zeilen.push(aktuell);
    }
    for zeile in logische_zeilen {
        let Some(wert) = zeile.trim_start().strip_prefix("ExecStart=") else {
            continue;
        };
        let wert = wert.trim_start_matches(['-', '@', '+', '!', ':']).trim();
        if wert.is_empty() {
            continue;
        }
        let teile = systemd_zeile_teilen(wert);
        if let Some(ziel) = rclone_ziel_aus_befehl(&teile) {
            return Some(ziel);
        }
    }
    None
}

fn rclone_ziel_aufloesen(befehl: &[String]) -> std::result::Result<RcloneZiel, String> {
    if befehl.is_empty() {
        return Err("Kein Google-Drive-Befehl eingerichtet.".into());
    }
    if let Some(ziel) = rclone_ziel_aus_befehl(befehl) {
        return Ok(ziel);
    }
    if befehl.len() == 4
        && befehl[0] == "systemctl"
        && befehl[1] == "--user"
        && befehl[2] == "start"
        && befehl[3].ends_with(".service")
    {
        let out = crate::sync::ohne_konsole(&mut std::process::Command::new("systemctl"))
            .args(["--user", "cat", &befehl[3]])
            .output()
            .map_err(|e| format!("systemctl: {e}"))?;
        if !out.status.success() {
            let text = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if text.is_empty() {
                format!("systemctl endete mit {}", out.status)
            } else {
                text
            });
        }
        let unit = String::from_utf8_lossy(&out.stdout);
        return rclone_ziel_aus_systemd_unit(&unit).ok_or_else(|| {
            format!(
                "Im Dienst „{}“ wurde kein rclone-Ziel für Google Drive gefunden.",
                befehl[3]
            )
        });
    }
    Err("Im Drive-Befehl wurde kein rclone-Ziel für Google Drive gefunden.".into())
}

fn rclone_datei_befehl(
    ziel: &RcloneZiel,
    vault_wurzel: &Path,
    rel_pfad: &str,
) -> Result<(Vec<String>, String)> {
    pruefe_pfad(rel_pfad)?;
    let ist_gdoc = ist_google_dokument(rel_pfad);
    let ziel_rel = google_dokument_pdf_pfad(rel_pfad).unwrap_or_else(|| rel_pfad.to_string());
    let ziel_pfad = pruefe_ohne_symlinks(vault_wurzel, &ziel_rel)?;
    let ziel_ordner = ziel_pfad.parent().unwrap_or(vault_wurzel);

    // If the Datei-Vault is a subfolder of the synced local root, include that prefix on the remote.
    let unter = ziel.lokal.as_deref().and_then(|lokal| {
        let rel = unter_wurzel(
            &normalisiere_pfad(vault_wurzel),
            &normalisiere_pfad(Path::new(lokal)),
        )?;
        let text = rel
            .components()
            .filter_map(|c| c.as_os_str().to_str())
            .collect::<Vec<_>>()
            .join("/");
        (!text.is_empty()).then_some(text)
    });
    let remote_rel = match unter {
        Some(u) => format!("{u}/{ziel_rel}"),
        None => ziel_rel.clone(),
    };
    let remote_quelle = if ziel.remote.ends_with(':') {
        format!("{}{remote_rel}", ziel.remote)
    } else {
        format!("{}/{remote_rel}", ziel.remote.trim_end_matches('/'))
    };

    let mut cmd = vec![ziel.programm.clone(), "copy".into()];
    if ist_gdoc {
        cmd.push("--drive-export-formats".into());
        cmd.push("pdf".into());
    }
    cmd.push(remote_quelle);
    cmd.push(ohne_verbatim(ziel_ordner).to_string_lossy().into_owned());
    Ok((cmd, ziel_rel))
}

/// Downloads one missing ("kommt noch") file from Google Drive via `rclone copy`.
/// Google Docs (`.gdoc`, `.gsheet`, `.gslides`) are exported as a sibling `.pdf` copy.
/// Returns the ID of the downloaded file (for Google Docs, the new `.pdf` file's ID).
pub fn datei_herunterladen(
    v: &Vault,
    vault: Id,
    datei: Id,
) -> std::result::Result<Id, AbgleichFehler> {
    let fehler = |text: String| fehler_einordnen("drive", &text);
    let wurzel = wurzel(v, vault).map_err(|e| fehler(e.to_string()))?;
    let s = stand_von(v, vault).map_err(|e| fehler(e.to_string()))?;
    let d = s
        .dateien
        .get(&datei)
        .ok_or_else(|| fehler(format!("Datei {datei} ist im Gedächtnis nicht bekannt")))?;
    let befehl = drive_befehl(v);
    let ziel = rclone_ziel_aufloesen(&befehl).map_err(fehler)?;
    let (copy_befehl, ziel_rel) =
        rclone_datei_befehl(&ziel, &wurzel, &d.pfad).map_err(|e| fehler(e.to_string()))?;
    let ziel_pfad = pruefe_ohne_symlinks(&wurzel, &ziel_rel).map_err(|e| fehler(e.to_string()))?;
    if let Some(ordner) = ziel_pfad.parent() {
        std::fs::create_dir_all(ordner)
            .map_err(|e| fehler(format!("{}: {e}", ordner.display())))?;
    }
    drive_abgleichen(&copy_befehl).map_err(fehler)?;
    let meta = std::fs::symlink_metadata(&ziel_pfad)
        .map_err(|_| fehler(format!("object not found: {ziel_rel}")))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(fehler(format!(
            "{ziel_rel} ist keine reguläre Datei im Datei-Vault"
        )));
    }
    let ordner = ziel_rel.rsplit_once('/').map_or("", |(o, _)| o);
    crate::datei_cache::ungueltig(&ziel_pfad);
    einlesen_im_ordner(v, vault, ordner).map_err(|e| fehler(e.to_string()))?;
    let neu_stand = stand_von(v, vault).map_err(|e| fehler(e.to_string()))?;
    neu_stand
        .nach_pfad()
        .get(ziel_rel.as_str())
        .copied()
        .ok_or_else(|| fehler(format!("Datei {ziel_rel} nach dem Laden nicht gefunden")))
}

fn gedaechtnis_abgleichen(v: &Vault, auto: Option<bool>) -> Result<Option<crate::sync::AutoAus>> {
    let r = if let Some(testinstanz) = auto {
        // Same guard as the app's automatic sync: a copy may carry the real remote.
        if let Some(grund) = crate::sync::auto_sperre(v.root(), testinstanz)? {
            return Ok(Some(grund));
        }
        crate::sync::sync_jetzt_unbeaufsichtigt(v.root(), "abgleich")?
    } else {
        crate::sync::sync_jetzt(v.root(), "abgleich")?
    };
    match r.geholt {
        crate::sync::PullOutcome::Conflicts(k) => Err(Error::Git(format!(
            "Konflikt in: {}",
            k.into_iter().map(|c| c.path).collect::<Vec<_>>().join(", ")
        ))),
        _ => Ok(None),
    }
}

/// Sync Google Drive with [`drive_befehl`] and the memory over Git side by side, then read
/// every Datei-Vault of this device anew (that needs both done). A failed step (no network) is reported and the rest
/// still runs, so the folders stay current. `auto`: `None` by hand; `Some(testinstanz)` nobody
/// watches (the app's start), git must not ask for a sign-in and [`crate::sync::auto_sperre`]
/// decides, with the app's own `testinstanz`, whether the memory step runs at all.
pub fn abgleichen(v: &Vault, auto: Option<bool>) -> Abgleich {
    abgleichen_mit(v, auto, &mut |_, _, _| {})
}

/// [`abgleichen`] that reports `(step, files read, files on disk)` as it goes: each step once when
/// it starts (`0, 0`), then the files of [`einlesen_mit`], so the app can show where it is.
pub fn abgleichen_mit(
    v: &Vault,
    auto: Option<bool>,
    melde: &mut dyn FnMut(&str, usize, usize),
) -> Abgleich {
    let mut fehler = Vec::new();
    let mut fehlt = |schritt: &str, text: String| fehler.push(fehler_einordnen(schritt, &text));
    // Drive (a folder outside the vault) and the memory (Git in the vault) do not touch each other,
    // so they run side by side: a slow Drive no longer holds the Git sync back, or the other way round.
    // One report for both: the app words it "Google Drive und Gedächtnis".
    melde("drive", 0, 0);
    let befehl = drive_befehl(v);
    let ((drive, t_drive), (gedaechtnis, t_gedaechtnis)) = std::thread::scope(|s| {
        let drive = s.spawn(|| {
            let t = std::time::Instant::now();
            (drive_abgleichen(&befehl), t.elapsed())
        });
        let t = std::time::Instant::now();
        let g = gedaechtnis_abgleichen(v, auto);
        let g = (g, t.elapsed());
        let d = drive
            .join()
            .unwrap_or_else(|_| (Err("drive: Abbruch".into()), Default::default()));
        (d, g)
    });
    let mut zeiten = vec![
        AbgleichZeit {
            schritt: "drive".into(),
            ms: t_drive.as_millis() as u64,
        },
        AbgleichZeit {
            schritt: "gedaechtnis".into(),
            ms: t_gedaechtnis.as_millis() as u64,
        },
    ];
    if let Err(e) = drive {
        fehlt("drive", e);
    }
    let gedaechtnis_aus = gedaechtnis.unwrap_or_else(|e| {
        fehlt("gedaechtnis", e.to_string());
        None
    });
    let t_einlesen = std::time::Instant::now();
    let mut neu = Vec::new();
    match vaults(v) {
        Err(e) => fehlt("einlesen", e.to_string()),
        Ok(liste) => {
            for dv in liste.into_iter().filter(|d| d.pfad.is_some()) {
                let gefunden = einlesen_mit(v, dv.id, &mut |f, g| melde("einlesen", f, g))
                    .and_then(|r| {
                        let s = stand_von(v, dv.id)?;
                        Ok(s.vorschlaege(dv.id, r.neu))
                    });
                match gefunden {
                    Ok(n) => neu.extend(n),
                    Err(e) => fehlt("einlesen", format!("{}: {e}", dv.name)),
                }
            }
        }
    }
    zeiten.push(AbgleichZeit {
        schritt: "einlesen".into(),
        ms: t_einlesen.elapsed().as_millis() as u64,
    });
    let zeit = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    let mut d = abgleich_lesen(v);
    d.zuletzt = Some(zeit.clone());
    if let Err(e) = write_json(&abgleich_datei(v), &d) {
        fehlt("zeit", e.to_string());
    }
    Abgleich {
        zeit,
        neu,
        fehler,
        gedaechtnis_aus,
        zeiten,
    }
}

/// Records what a file is. `cortex` must be a folder that is a Cortex now.
pub fn einordnen(v: &Vault, vault: Id, datei: Id, art: &str, cortex: Option<&str>) -> Result<()> {
    einordnen_mit(v, vault, datei, art, cortex, None, None)
}

/// Longest origin ("Prof. Huber, Skriptum WS 25") a file keeps.
pub const MAX_HERKUNFT: usize = 120;

/// Files a file as the user confirmed it from a proposal of Claude ("Ordner einordnen lassen"),
/// logged with `von: claude`. `geaendert`: the user changed the proposal before saying yes. The
/// Cortex stays the file's own while that is still one, else the rule of [`vorschlagen`] decides.
pub fn claude_uebernehmen(
    v: &Vault,
    vault: Id,
    datei: Id,
    art: &str,
    herkunft: Option<&str>,
    geaendert: bool,
) -> Result<()> {
    let herkunft = herkunft.map(str::trim).filter(|h| !h.is_empty());
    if let Some(h) = herkunft {
        if h.chars().count() > MAX_HERKUNFT || h.contains(char::is_control) {
            return Err(abgelehnt(format!(
                "Herkunft: eine Zeile mit höchstens {MAX_HERKUNFT} Zeichen"
            )));
        }
    }
    let s = stand_von(v, vault)?;
    let Some(d) = s.dateien.get(&datei) else {
        return Err(abgelehnt(format!(
            "Datei {datei} ist im Gedächtnis nicht bekannt"
        )));
    };
    let cortex = match d.cortex.as_deref() {
        Some(c) if s.gilt(c, Schalter::Cortex) => Some(c.to_string()),
        _ => vorschlagen(&d.pfad, &s.cortexe()).1,
    };
    let vorschlag = if geaendert { "geaendert" } else { "bestaetigt" };
    einordnen_mit(
        v,
        vault,
        datei,
        art,
        cortex.as_deref(),
        Some(vorschlag),
        Some((herkunft, "claude")),
    )
}

/// [`einordnen`]; `vorschlag` (`bestaetigt` or `geaendert`) says how it came from a proposal,
/// `von` who proposed (with the origin), when it was not the rule.
fn einordnen_mit(
    v: &Vault,
    vault: Id,
    datei: Id,
    art: &str,
    cortex: Option<&str>,
    vorschlag: Option<&str>,
    von: Option<(Option<&str>, &str)>,
) -> Result<()> {
    let s = stand_von(v, vault)?;
    let Some(d) = s.dateien.get(&datei) else {
        return Err(abgelehnt(format!(
            "Datei {datei} ist im Gedächtnis nicht bekannt"
        )));
    };
    // An app kind only where the app gives it: below its folder in a Cortex.
    let app_art = APP_ARTEN.contains(&art) && vorschlagen(&d.pfad, &s.cortexe()).0 == art;
    if !WAEHLBAR.contains(&art) && !app_art {
        return Err(abgelehnt(format!(
            "unbekannte Art {art:?}, erlaubt: {}",
            WAEHLBAR.join(", ")
        )));
    }
    if let Some(c) = cortex.filter(|c| !s.gilt(c, Schalter::Cortex)) {
        return Err(abgelehnt(format!("{c:?} ist kein Cortex")));
    }
    let mut e = eingeordnet(vault, datei, art, cortex, vorschlag);
    if let Some((herkunft, wer)) = von {
        e["von"] = wer.into();
        if let Some(h) = herkunft {
            e["herkunft"] = h.into();
        }
    } else if let Some(h) = &d.herkunft {
        e["herkunft"] = h.as_str().into();
    }
    anhaengen(v, vec![ereignis(e)])
}

/// The `datei_eingeordnet` event, unchecked.
fn eingeordnet(
    vault: Id,
    datei: Id,
    art: &str,
    cortex: Option<&str>,
    vorschlag: Option<&str>,
) -> Value {
    let mut e = json!({"art": "datei_eingeordnet", "vault": vault.to_string(),
        "datei": datei.to_string(), "dateiart": art});
    if let Some(c) = cortex {
        e["cortex"] = c.into();
    }
    if let Some(w) = vorschlag {
        e["vorschlag"] = w.into();
    }
    e
}

/// Moves or renames a file on disk, on the user's own action: always allowed, the switch
/// `verschieben` is for the tutor only. `nach` is relative.
pub fn verschieben(v: &Vault, vault: Id, datei: Id, nach: &str) -> Result<()> {
    verschieben_mit_lauf(v, vault, datei, nach, None)
}

/// Like [`verschieben`], tagging the `datei_verschoben` event with an optional `lauf` ID so a
/// whole sorting run can be undone together.
pub fn verschieben_mit_lauf(
    v: &Vault,
    vault: Id,
    datei: Id,
    nach: &str,
    lauf: Option<&str>,
) -> Result<()> {
    v.device()?.ok_or(Error::NoDevice)?;
    pruefe_pfad(nach)?;
    let wurzel = wurzel(v, vault)?;
    let s = stand_von(v, vault)?;
    let Some(d) = s.dateien.get(&datei) else {
        return Err(abgelehnt(format!(
            "Datei {datei} ist im Gedächtnis nicht bekannt"
        )));
    };
    pruefe_pfad(&d.pfad)?;
    let quelle = pruefe_ohne_symlinks(&wurzel, &d.pfad)?;
    let ziel = pruefe_ohne_symlinks(&wurzel, nach)?;
    if !std::fs::symlink_metadata(&quelle).is_ok_and(|m| m.file_type().is_file()) {
        return Err(abgelehnt(
            "die Datei kommt noch, sie liegt hier nicht auf der Platte",
        ));
    }
    if ziel.symlink_metadata().is_ok() || s.nach_pfad().contains_key(nach) {
        return Err(abgelehnt(format!("am Ziel {nach:?} liegt schon etwas")));
    }
    if !ziel.parent().is_some_and(Path::is_dir) {
        return Err(abgelehnt(format!(
            "den Zielordner von {nach:?} gibt es nicht"
        )));
    }
    let ev = DateiVerschobenEreignis {
        art: "datei_verschoben".into(),
        vault,
        datei,
        von: d.pfad.clone(),
        nach: nach.to_string(),
        lauf: lauf.map(str::to_string),
    };
    let event = ereignis(serde_json::to_value(ev)?);
    crate::atomic::rename(&quelle, &ziel)?;
    if let Err(e) = anhaengen(v, vec![event]) {
        // Best-effort rollback so disk and log do not diverge.
        let _ = crate::atomic::rename(&ziel, &quelle);
        return Err(e);
    }
    Ok(())
}

/// Files a sorted file with optional `herkunft`, deriving `cortex` from its current path.
pub(crate) fn einordnen_sortiert(
    v: &Vault,
    vault: Id,
    datei: Id,
    art: &str,
    herkunft: Option<&str>,
) -> Result<()> {
    let herkunft = herkunft.map(str::trim).filter(|h| !h.is_empty());
    if let Some(h) = herkunft {
        if h.chars().count() > MAX_HERKUNFT || h.contains(char::is_control) {
            return Err(abgelehnt(format!(
                "Herkunft: eine Zeile mit höchstens {MAX_HERKUNFT} Zeichen"
            )));
        }
    }
    let s = stand_von(v, vault)?;
    let Some(d) = s.dateien.get(&datei) else {
        return Err(abgelehnt(format!(
            "Datei {datei} ist im Gedächtnis nicht bekannt"
        )));
    };
    let cortex = vorschlagen(&d.pfad, &s.cortexe()).1;
    let von = herkunft.map(|h| (Some(h), "sortieren"));
    einordnen_mit(v, vault, datei, art, cortex.as_deref(), None, von)
}

/// „Datei neu zuordnen“ (WBB3): what named the lost file `von` (its fixed ID or a PDF path) means
/// `datei` from now on. Only appended; the formulas and boards naming `von` stay as they are.
pub fn neu_zuordnen(v: &Vault, von: &str, datei: Id) -> Result<()> {
    let von = von.trim();
    if von.is_empty() || von.chars().count() > 1000 || von.chars().any(char::is_control) {
        return Err(abgelehnt(
            "`von` ist die Kennung oder der Pfad der alten Datei.",
        ));
    }
    let (vault, d) = datei_nach_kennung(v, datei)?
        .filter(|(_, d)| d.da)
        .ok_or_else(|| abgelehnt("Diese Datei liegt nicht auf diesem Gerät."))?;
    if von == datei.to_string() {
        return Err(abgelehnt("Das ist dieselbe Datei."));
    }
    let endung = datei_endung(&d.pfad).to_lowercase();
    if endung != "pdf" && endung != "md" {
        return Err(abgelehnt(
            "Zuordnen lassen sich nur PDFs und Notizen (.md).",
        ));
    }
    let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(v)?;
    if crate::steuerung::pdf_verdeckt(&verdeckt, &d.pfad) {
        return Err(abgelehnt(
            "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.",
        ));
    }
    anhaengen(
        v,
        vec![ereignis(json!({"art": "datei_zugeordnet", "von": von,
            "vault": vault.to_string(), "datei": datei.to_string()}))],
    )
}

/// The file `kennung` (a fixed ID or a PDF path) stands for today, after every
/// [`neu_zuordnen`]; `None` when it was never assigned anew.
pub fn zugeordnet(v: &Vault, kennung: &str) -> Result<Option<Id>> {
    let log = ereignisse(v)?;
    let mut nach: BTreeMap<&str, Id> = BTreeMap::new();
    for e in &log.events {
        if text(e, "art") != Some("datei_zugeordnet") {
            continue;
        }
        let (Some(von), Some(ziel)) = (text(e, "von"), kennung_text(e, "datei")) else {
            continue;
        };
        // The target of the last choice is the real file: an older line leading away from it
        // would make a circle.
        nach.remove(ziel.0);
        nach.insert(von, ziel.1);
    }
    let mut jetzt = nach.get(kennung.trim()).copied();
    for _ in 0..nach.len() {
        match jetzt.and_then(|id| nach.get(id.to_string().as_str())) {
            Some(&weiter) => jetzt = Some(weiter),
            None => break,
        }
    }
    Ok(jetzt)
}

fn kennung_text<'a>(e: &'a Event, k: &str) -> Option<(&'a str, Id)> {
    let t = text(e, k)?;
    Some((t, t.parse().ok()?))
}

/// Records that the user opened a file in the app.
pub fn geoeffnet(v: &Vault, vault: Id, datei: Id) -> Result<()> {
    if !stand_von(v, vault)?.dateien.contains_key(&datei) {
        return Err(abgelehnt(format!(
            "Datei {datei} ist im Gedächtnis nicht bekannt"
        )));
    }
    anhaengen(
        v,
        vec![ereignis(
            json!({"art": "datei_geoeffnet", "vault": vault.to_string(),
            "datei": datei.to_string()}),
        )],
    )
}

/// Every folder below the Datei-Vault on this device, sorted, also the empty ones the memory
/// cannot know (it only holds files). Hidden names and symlinks are left out, as in [`einlesen`].
pub fn ordner_liste(v: &Vault, vault: Id) -> Result<Vec<String>> {
    Ok(gefundene(&wurzel(v, vault)?, None, &mut |_, _| {}, false)?.1)
}

/// Where a known file lies on this device; "kommt noch" if Drive has not brought it yet.
/// Symlinks and paths resolving outside the Datei-Vault are rejected.
fn auf_platte_mit_meta(
    v: &Vault,
    vault: Id,
    datei: Id,
) -> Result<(PathBuf, String, std::fs::Metadata)> {
    let wurzel = wurzel(v, vault)?;
    let s = stand_von(v, vault)?;
    let d = s
        .dateien
        .get(&datei)
        .ok_or_else(|| abgelehnt(format!("Datei {datei} ist im Gedächtnis nicht bekannt")))?;
    pruefe_pfad(&d.pfad)?;
    let pfad = pruefe_ohne_symlinks(&wurzel, &d.pfad)?;
    let meta = match std::fs::symlink_metadata(&pfad) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(abgelehnt(format!(
                "{} kommt noch, sie liegt hier nicht auf der Platte",
                d.pfad
            )));
        }
        Err(e) => return Err(io(&pfad)(e)),
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(abgelehnt(format!(
            "{} ist keine reguläre Datei im Datei-Vault",
            d.pfad
        )));
    }
    let wurzel_echt = std::fs::canonicalize(&wurzel).map_err(io(&wurzel))?;
    let pfad_echt = std::fs::canonicalize(&pfad).map_err(io(&pfad))?;
    if !pfad_echt.starts_with(&wurzel_echt) {
        return Err(abgelehnt(format!(
            "{} zeigt aus dem Datei-Vault hinaus",
            d.pfad
        )));
    }
    Ok((pfad_echt, d.pfad.clone(), meta))
}

fn auf_platte(v: &Vault, vault: Id, datei: Id) -> Result<(PathBuf, String)> {
    let (pfad, rel, _) = auf_platte_mit_meta(v, vault, datei)?;
    Ok((pfad, rel))
}

/// Canonical path of a known regular file inside a Datei-Vault on this device.
/// Rejects missing files ("kommt noch"), symlinks, and any path outside the vault.
/// Strips Windows `\\?\` verbatim prefixes so OS openers and external programs accept the path.
pub fn datei_pfad(v: &Vault, vault: Id, datei: Id) -> Result<PathBuf> {
    let (pfad, _) = auf_platte(v, vault, datei)?;
    Ok(ohne_verbatim(&pfad))
}

/// The bytes of a known file (a PDF to show), up to [`crate::pdf::MAX_BYTES`].
pub fn lies(v: &Vault, vault: Id, datei: Id) -> Result<Vec<u8>> {
    let (pfad, rel, meta) = auf_platte_mit_meta(v, vault, datei)?;
    if meta.len() > crate::pdf::MAX_BYTES {
        return Err(abgelehnt(format!(
            "{rel} ist zu groß, um es hier zu öffnen"
        )));
    }
    crate::datei_cache::lies_bytes(&pfad, &meta)
}

/// File modification time (Unix ms) and byte length of a known file on disk, for PDF cache validation.
pub fn meta(v: &Vault, vault: Id, datei: Id) -> Result<(u64, u64)> {
    let (_, _, m) = auf_platte_mit_meta(v, vault, datei)?;
    let mtime_ms = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    Ok((mtime_ms, m.len()))
}

/// Writes annotated PDF bytes of a known file back to disk, creating `<name>.original.pdf` once beforehand.
/// `stand` as in [`crate::pdf_anmerkungen::schreibe`].
pub fn pdf_schreiben(v: &Vault, vault: Id, datei: Id, bytes: &[u8], stand: &str) -> Result<()> {
    let (pfad, rel) = auf_platte(v, vault, datei)?;
    if !rel.to_ascii_lowercase().ends_with(".pdf") {
        return Err(abgelehnt(format!("{rel} ist keine PDF-Datei")));
    }
    let _sperre = crate::bruecke::sperre_nehmen(v)?;
    crate::pdf_anmerkungen::schreibe_pfad(&pfad, &rel, bytes, stand)
}

/// Sticky notes inside a known PDF of a Datei-Vault (`crate::pdf_notizen`).
pub fn pdf_notizen(v: &Vault, vault: Id, datei: Id) -> Result<Vec<crate::pdf_notizen::Notiz>> {
    let bytes = lies(v, vault, datei)?;
    crate::pdf_notizen::liste(&bytes)
}

fn pdf_notiz_aendern<T>(
    v: &Vault,
    vault: Id,
    datei: Id,
    aendern: impl FnOnce(&[u8]) -> Result<(Vec<u8>, T)>,
) -> Result<(String, T)> {
    let (pfad, rel) = auf_platte(v, vault, datei)?;
    if !rel.to_ascii_lowercase().ends_with(".pdf") {
        return Err(abgelehnt(format!("{rel} ist keine PDF-Datei")));
    }
    let _sperre = crate::bruecke::sperre_nehmen(v)?;
    let alt = std::fs::read(&pfad).map_err(io(&pfad))?;
    let (neu, ergebnis) = aendern(&alt)?;
    crate::pdf_anmerkungen::schreibe_pfad_aktuell(&pfad, &rel, &neu)?;
    Ok((rel, ergebnis))
}

fn pdf_notiz_frage(
    rel: &str,
    notiz: crate::pdf_notizen::Notiz,
) -> (crate::pdf_notizen::Notiz, Option<String>) {
    let frage = crate::pdf_notizen::fragt_tutor(&notiz.text)
        .then(|| crate::pdf_notizen::frage_an_tutor(rel, &notiz));
    (notiz, frage)
}

/// Sets a sticky note inside a known PDF of a Datei-Vault; with `@Tutor` returns the tutor prompt.
pub fn pdf_notiz_setzen(
    v: &Vault,
    vault: Id,
    datei: Id,
    seite: u32,
    ort: (f64, f64),
    text: &str,
) -> Result<(crate::pdf_notizen::Notiz, Option<String>)> {
    let (rel, notiz) = pdf_notiz_aendern(v, vault, datei, |alt| {
        crate::pdf_notizen::setze(alt, seite, Some(ort), text, crate::bretter::Wer::Ich)
    })?;
    Ok(pdf_notiz_frage(&rel, notiz))
}

/// Updates the text of an existing sticky note inside a known PDF of a Datei-Vault.
pub fn pdf_notiz_bearbeiten(
    v: &Vault,
    vault: Id,
    datei: Id,
    notiz: &str,
    text: &str,
) -> Result<(crate::pdf_notizen::Notiz, Option<String>)> {
    let (rel, aktualisiert) = pdf_notiz_aendern(v, vault, datei, |alt| {
        crate::pdf_notizen::bearbeite(alt, notiz, text)
    })?;
    Ok(pdf_notiz_frage(&rel, aktualisiert))
}

/// Deletes an existing sticky note inside a known PDF of a Datei-Vault.
pub fn pdf_notiz_loeschen(v: &Vault, vault: Id, datei: Id, notiz: &str) -> Result<()> {
    pdf_notiz_aendern(v, vault, datei, |alt| {
        Ok((crate::pdf_notizen::loesche(alt, notiz)?, ()))
    })?;
    Ok(())
}

fn ist_md(pfad: &str) -> bool {
    pfad.to_lowercase().ends_with(".md")
}

fn ist_tex(pfad: &str) -> bool {
    pfad.to_lowercase().ends_with(".tex")
}

fn ist_whiteboard(pfad: &str) -> bool {
    pfad.to_lowercase().ends_with(".whiteboard")
}

/// The text of a known Markdown, `.whiteboard`, plain-text/code, or read-only Office file
/// (`.docx`, `.pptx`, 0.9 FB2416). A file without frontmatter stays without.
pub fn text_lesen(v: &Vault, vault: Id, datei: Id) -> Result<String> {
    let (pfad, rel, meta) = auf_platte_mit_meta(v, vault, datei)?;
    if dokument::ist_office_endung(&rel) {
        return dokument::extrahiere_office_pfad(&pfad, &rel, &meta);
    }
    let erlaubt = ist_md(&rel) || ist_whiteboard(&rel) || dokument::ist_text_endung(&rel);
    if !erlaubt {
        return Err(abgelehnt(format!(
            "{rel} ist keine lesbare Text- oder Dokumentdatei"
        )));
    }
    if dokument::ist_text_endung(&rel) && meta.len() > dokument::MAX_TEXT_BYTES {
        return Err(abgelehnt(format!("{rel} ist zu groß, um es hier zu lesen")));
    }
    // Not lossy: a file that is not UTF-8 would be damaged by saving it back.
    String::from_utf8(crate::datei_cache::lies_bytes(&pfad, &meta)?)
        .map_err(|_| abgelehnt(format!("{rel} ist kein UTF-8-Text")))
}

/// Saves the text of a known Markdown or LaTeX (`.tex`) file exactly as given; the app never adds
/// a header. `vorher` is the text the caller last read or wrote: if the disk holds something else,
/// another device or program changed the file, and saving would destroy that change.
pub fn text_schreiben(v: &Vault, vault: Id, datei: Id, vorher: &str, text: &str) -> Result<()> {
    let (pfad, rel) = auf_platte(v, vault, datei)?;
    if !ist_md(&rel) && !ist_tex(&rel) {
        return Err(abgelehnt(format!(
            "{rel} ist keine Markdown- oder LaTeX-Datei"
        )));
    }
    // shortcut: a change landing between this read and the write is not caught; needs a file lock if sync tools ever race this closely.
    if std::fs::read(&pfad).map_err(io(&pfad))? != vorher.as_bytes() {
        crate::datei_cache::ungueltig(&pfad);
        return Err(abgelehnt(format!(
            "{rel} wurde außerhalb der App geändert; öffne die Datei neu, damit nichts verloren geht"
        )));
    }
    crate::atomic::write_atomic(&pfad, text.as_bytes())
}

/// Walks `rel` component by component below `basis` and rejects any symlink component.
fn pruefe_ohne_symlinks(basis: &Path, rel: &str) -> Result<PathBuf> {
    let mut aktuell = basis.to_path_buf();
    for seg in rel.split('/').filter(|s| !s.is_empty()) {
        aktuell.push(seg);
        match std::fs::symlink_metadata(&aktuell) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(abgelehnt(format!(
                    "Symlinks sind im Datei-Vault nicht erlaubt: {rel:?}"
                )));
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(io(&aktuell)(e)),
        }
    }
    Ok(aktuell)
}

/// Checks a new name in an existing folder of the Datei-Vault and gives its place on disk.
fn neuer_platz(v: &Vault, vault: Id, pfad: &str) -> Result<PathBuf> {
    pruefe_pfad(pfad)?;
    let ziel = pruefe_ohne_symlinks(&wurzel(v, vault)?, pfad)?;
    if !ziel.parent().is_some_and(Path::is_dir) {
        return Err(abgelehnt(format!("den Ordner von {pfad:?} gibt es nicht")));
    }
    if ziel.symlink_metadata().is_ok() {
        return Err(abgelehnt(format!("{pfad:?} gibt es schon")));
    }
    Ok(ziel)
}

/// Creates an empty Markdown file (no header) and records it as found, so it has its fixed ID.
pub fn notiz_anlegen(v: &Vault, vault: Id, pfad: &str) -> Result<Id> {
    if !ist_md(pfad) {
        return Err(abgelehnt(format!("{pfad:?} muss auf .md enden")));
    }
    anlegen(v, vault, pfad, b"")
}

/// Registers a single newly written file directly via `datei_neu` (or updates its metadata if
/// the path was already known in the log) without scanning the whole vault.
fn registriere_datei(v: &Vault, vault: Id, pfad: &str, ziel: &Path) -> Result<Id> {
    if pfad.ends_with(".partial") {
        return Err(abgelehnt(format!("{pfad:?} wurde nicht eingelesen")));
    }
    let meta = std::fs::symlink_metadata(ziel).map_err(io(ziel))?;
    let groesse = meta.len();
    let geaendert = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64);
    let s = stand_von(v, vault)?;
    if let Some(&id) = s.nach_pfad().get(pfad) {
        let d = &s.dateien[&id];
        if (d.groesse, d.geaendert) != (groesse, geaendert) {
            crate::datei_cache::ungueltig(ziel);
            anhaengen(
                v,
                vec![ereignis(
                    json!({"art": "datei_geaendert", "vault": vault.to_string(),
                    "datei": id.to_string(), "groesse": groesse, "geaendert": geaendert}),
                )],
            )?;
        }
        return Ok(id);
    }
    let abgeleitet = Id::from_parts(
        0,
        crate::learnharness::fnv1a_128(format!("{vault}/{pfad}/{groesse}").as_bytes()),
    );
    let id = if s.dateien.contains_key(&abgeleitet) {
        Id::new()
    } else {
        abgeleitet
    };
    anhaengen(
        v,
        vec![ereignis(
            json!({"art": "datei_neu", "vault": vault.to_string(),
            "datei": id.to_string(), "pfad": pfad, "groesse": groesse, "geaendert": geaendert}),
        )],
    )?;
    Ok(id)
}

/// Like [`notiz_anlegen`], with `inhalt` in it (the clean solution as a PDF).
pub fn anlegen(v: &Vault, vault: Id, pfad: &str, inhalt: &[u8]) -> Result<Id> {
    v.device()?.ok_or(Error::NoDevice)?;
    let ziel = neuer_platz(v, vault, pfad)?;
    crate::atomic::write_atomic_new(&ziel, inhalt)?;
    let id = match registriere_datei(v, vault, pfad, &ziel) {
        Ok(id) => id,
        Err(e) => {
            let _ = crate::atomic::remove_file(&ziel);
            return Err(e);
        }
    };
    let s = stand_von(v, vault)?;
    // Made here as a note, so it is no proposal under "Neu"; the Cortex as the rule would give it.
    let cortex = vorschlagen(pfad, &s.cortexe()).1;
    einordnen(v, vault, id, "notiz", cortex.as_deref())?;
    Ok(id)
}

/// Copies a file from anywhere on disk into `ordner` of the Datei-Vault under its own name (the
/// original stays) and reads it in, so it has its fixed ID and a proposal under "Neu". Never
/// overwrites what lies there.
// shortcut: the file is read into memory whole (at most `pdf::MAX_BYTES`); stream it if big files
// (videos) are ever dropped in.
pub fn hineinlegen(v: &Vault, vault: Id, quelle: &Path, ordner: &str) -> Result<Id> {
    v.device()?.ok_or(Error::NoDevice)?;
    pruefe_ordner(ordner)?;
    let meta = std::fs::metadata(quelle).map_err(io(quelle))?;
    let name = quelle
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|_| meta.is_file());
    let Some(name) = name else {
        return Err(abgelehnt(format!("{} ist keine Datei", quelle.display())));
    };
    if meta.len() > crate::pdf::MAX_BYTES {
        return Err(abgelehnt(format!("{name} ist zu groß zum Hineinlegen")));
    }
    let pfad = if ordner.is_empty() {
        name.to_string()
    } else {
        format!("{ordner}/{name}")
    };
    let ziel = neuer_platz(v, vault, &pfad)?;
    crate::atomic::write_atomic_new(&ziel, &std::fs::read(quelle).map_err(io(quelle))?)?;
    match registriere_datei(v, vault, &pfad, &ziel) {
        Ok(id) => Ok(id),
        Err(e) => {
            let _ = crate::atomic::remove_file(&ziel);
            Err(e)
        }
    }
}

/// Creates a folder. Folders have no event: the memory only knows files.
pub fn ordner_anlegen(v: &Vault, vault: Id, pfad: &str) -> Result<()> {
    let ziel = neuer_platz(v, vault, pfad)?;
    std::fs::create_dir(&ziel).map_err(io(&ziel))
}

/// What a `[[…]]` link in a plain Markdown file names, as Obsidian reads it: the part before `|`
/// and `#`, without its folders and `.md`, in lower case.
fn link_name(inhalt: &str) -> String {
    let ziel = inhalt.split(['|', '#']).next().unwrap_or("").trim();
    let teil = ziel.rsplit('/').next().unwrap_or(ziel).to_lowercase();
    teil.strip_suffix(".md").unwrap_or(&teil).to_string()
}

fn ordner_teil(pfad: &str) -> &str {
    pfad.rsplit_once('/').map_or("", |(o, _)| o)
}

/// `pfad` (lower case) without `.md`, and without any other extension, for comparing with a link.
fn link_formen(pfad: &str) -> [&str; 2] {
    let ohne_md = pfad.strip_suffix(".md").unwrap_or(pfad);
    let name_ab = pfad.rfind('/').map_or(0, |i| i + 1);
    let ohne_endung = pfad[name_ab..]
        .rfind('.')
        .filter(|&i| i > 0)
        .map_or(pfad, |i| &pfad[..name_ab + i]);
    [ohne_md, ohne_endung]
}

/// Every file by link name, built once: looking a link up stays cheap in a big vault. A file is
/// there under its name without `.md` (`true`, the exact name) and, if it has another extension,
/// also under its name without it (`false`), so `[[Blatt 5]]` finds `Blatt 5.pdf`.
fn nach_link_name(alle: &[Datei]) -> HashMap<String, Vec<(&Datei, bool)>> {
    let mut out: HashMap<String, Vec<(&Datei, bool)>> = HashMap::new();
    for d in alle {
        let genau = link_name(&d.pfad);
        let klein = d.pfad.to_lowercase();
        let stamm = link_name(link_formen(&klein)[1]);
        let id_str = crate::notizen::link_ziel(&d.pfad).map(|i| i.to_string().to_lowercase());
        if let Some(ref s) = id_str {
            if s != &genau && s != &stamm {
                out.entry(s.clone()).or_default().push((d, false));
            }
        }
        if stamm != genau {
            out.entry(stamm).or_default().push((d, false));
        }
        out.entry(genau).or_default().push((d, true));
    }
    out
}

/// The file a link `ziel` in a file of folder `hier` leads to: one on disk before one that is
/// "kommt noch", then the exact name (`Name.md` for `[[Name]]`) before one with another extension,
/// then one in the same folder, as Obsidian takes the nearest. A link with folders
/// (`[[Ordner/Name]]`, what Obsidian writes when a name is twice) only takes a path ending in them.
fn ziel_in(namen: &HashMap<String, Vec<(&Datei, bool)>>, hier: &str, ziel: &str) -> Option<Id> {
    let voll = ziel
        .split(['|', '#'])
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let voll = voll.strip_suffix(".md").unwrap_or(&voll);
    namen
        .get(&link_name(ziel))?
        .iter()
        .filter(|(d, _)| {
            let pfad = d.pfad.to_lowercase();
            !voll.contains('/')
                || link_formen(&pfad)
                    .iter()
                    .any(|p| *p == voll || p.ends_with(&format!("/{voll}")))
        })
        .min_by_key(|(d, genau)| (!d.da, !genau, ordner_teil(&d.pfad) != hier))
        .map(|(d, _)| d.kennung)
}

/// Where a click on `[[ziel]]` in file `von` goes; `None` if no file of that name is known.
pub fn verweis_ziel(v: &Vault, vault: Id, von: Id, ziel: &str) -> Result<Option<Id>> {
    let alle = dateien(v, vault)?;
    let hier = alle
        .iter()
        .find(|d| d.kennung == von)
        .map_or("", |d| ordner_teil(&d.pfad));
    Ok(ziel_in(&nach_link_name(&alle), hier, ziel))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct RueckverweisStempel {
    len: u64,
    mtime: std::time::SystemTime,
    #[cfg(unix)]
    ino: u64,
}

impl RueckverweisStempel {
    fn aus(meta: &std::fs::Metadata) -> Option<Self> {
        let mtime = meta.modified().ok()?;
        #[cfg(unix)]
        let ino = {
            use std::os::unix::fs::MetadataExt;
            meta.ino()
        };
        Some(Self {
            len: meta.len(),
            mtime,
            #[cfg(unix)]
            ino,
        })
    }
}

const MAX_RUECKVERWEIS_CACHE: usize = 4096;

/// Extracts `[[…]]` link targets from a canonical `.md` file, cached by `(len, mtime, ino)` and
/// reading uncached files through [`crate::datei_cache::lies_bytes`].
fn md_verweis_ziele(pfad_echt: &Path, meta: &std::fs::Metadata, max: u64) -> Option<Arc<[String]>> {
    type CacheMap = HashMap<PathBuf, (RueckverweisStempel, Arc<[String]>)>;
    static CACHE: std::sync::OnceLock<Mutex<CacheMap>> = std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let stempel = RueckverweisStempel::aus(meta);
    if let Some(s) = stempel {
        let map = cache.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((cached, ziele)) = map.get(pfad_echt) {
            if *cached == s {
                return Some(Arc::clone(ziele));
            }
        }
    }
    #[cfg(test)]
    RUECKVERWEIS_GELESEN.with(|n| n.set(n.get() + 1));
    let bytes = crate::datei_cache::lies_bytes(pfad_echt, meta).ok()?;
    let gelesen_len = bytes.len() as u64;
    if gelesen_len > max {
        return None;
    }
    let ziele: Arc<[String]> = String::from_utf8(bytes)
        .ok()
        .map(|t| {
            crate::notizen::link_stellen(&t)
                .into_iter()
                .map(|r| t[r].to_string())
                .collect::<Vec<_>>()
                .into()
        })
        .unwrap_or_else(|| Arc::from([]));
    if let Some(s) = stempel {
        if gelesen_len == s.len {
            let mut map = cache.lock().unwrap_or_else(PoisonError::into_inner);
            if map.len() >= MAX_RUECKVERWEIS_CACHE && !map.contains_key(pfad_echt) {
                map.clear();
            }
            map.insert(pfad_echt.to_path_buf(), (s, Arc::clone(&ziele)));
        }
    }
    Some(ziele)
}

/// The Markdown files of the Datei-Vault whose links lead to `datei`; links in code do not count.
/// Link targets per canonical `.md` file are cached by `(len, mtime)` and uncached files are read
/// through [`crate::datei_cache::lies_bytes`].
pub fn rueckverweise(v: &Vault, vault: Id, datei: Id) -> Result<Vec<Datei>> {
    let alle = dateien(v, vault)?;
    let Ok(root) = wurzel(v, vault) else {
        return Ok(Vec::new());
    };
    let Ok(root_echt) = std::fs::canonicalize(&root) else {
        return Ok(Vec::new());
    };
    let max = crate::lesen::MAX_BYTES;
    let namen = nach_link_name(&alle);
    Ok(alle
        .iter()
        .filter(|d| d.da && d.kennung != datei && ist_md(&d.pfad))
        .filter(|d| {
            let hier = ordner_teil(&d.pfad);
            // A file that cannot be read now links nowhere; the others still show.
            let pfad = pfad_unter(&root, &d.pfad);
            let Ok(meta) = std::fs::symlink_metadata(&pfad) else {
                return false;
            };
            if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > max {
                return false;
            }
            let Ok(pfad_echt) = std::fs::canonicalize(&pfad) else {
                return false;
            };
            if !pfad_echt.starts_with(&root_echt) {
                return false;
            }
            md_verweis_ziele(&pfad_echt, &meta, max).is_some_and(|ziele| {
                ziele
                    .iter()
                    .any(|z| ziel_in(&namen, hier, z) == Some(datei))
            })
        })
        .cloned()
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Git vault with a device name, as on one machine.
    fn geraet(name: &str) -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device(name).unwrap();
        (dir, v)
    }

    fn datei(root: &Path, rel: &str, inhalt: &str) {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, inhalt).unwrap();
    }

    /// The memory as a second device gets it through Git: the logs, not `.lern/`.
    fn zweites_geraet(von: &Vault) -> (tempfile::TempDir, Vault) {
        let (dir, v) = geraet("laptop");
        let ziel = v.path(ORDNER);
        std::fs::create_dir_all(&ziel).unwrap();
        for e in std::fs::read_dir(von.path(ORDNER)).unwrap() {
            let e = e.unwrap();
            std::fs::copy(e.path(), ziel.join(e.file_name())).unwrap();
        }
        (dir, v)
    }

    fn nach_pfad(v: &Vault, id: Id) -> BTreeMap<String, Datei> {
        dateien(v, id)
            .unwrap()
            .into_iter()
            .map(|d| (d.pfad.clone(), d))
            .collect()
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn drive_command_uses_host_libraries_from_an_appimage() {
        // Isolate the simulated AppImage environment from the other parallel tests.
        const PROBE: &str = "LERN_TEST_DRIVE_LIBRARY_PATH";
        if std::env::var_os(PROBE).is_some() {
            drive_abgleichen(&[
                "sh".into(),
                "-c".into(),
                r#"test "${LD_LIBRARY_PATH-unset}" = "$LERN_TEST_DRIVE_LIBRARY_PATH""#.into(),
            ])
            .unwrap();
            return;
        }
        let name = std::thread::current();
        for (appdir, paths, expected) in [
            (
                Some("/opt/app"),
                "/opt/app/usr/lib:/opt/lib:/opt/app2/lib:/opt/app",
                "/opt/lib:/opt/app2/lib",
            ),
            (
                Some("/tmp/.mount_app/"),
                "/tmp/.mount_app/usr/lib/:",
                "unset",
            ),
            (
                Some("/tmp/.mount_new"),
                "/tmp/.mount_new/usr/lib:/tmp/.mount_old/usr/lib:/opt/lib",
                "/opt/lib",
            ),
            (
                None,
                "/tmp/.mount_brainfjjcdbA/usr/lib/:/opt/lib",
                "/opt/lib",
            ),
            (None, "/tmp/.mount_brainfjjcdbA/usr/lib/:", "unset"),
        ] {
            let mut cmd = std::process::Command::new(std::env::current_exe().unwrap());
            cmd.args(["--exact", name.name().unwrap(), "--nocapture"])
                .env("LD_LIBRARY_PATH", paths)
                .env(PROBE, expected);
            match appdir {
                Some(dir) => cmd.env("APPDIR", dir),
                None => cmd.env_remove("APPDIR"),
            };
            let status = cmd.status().unwrap();
            assert!(
                status.success(),
                "failed for appdir={appdir:?}, paths={paths:?}"
            );
        }
    }

    #[test]
    fn a_second_device_recognises_the_folder_and_shows_what_has_not_arrived() {
        let (_g, pc) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Blatt 5.pdf", "pdf");
        datei(drive.path(), "00_Inbox/notiz.md", "# ohne Kopf");
        let e = einrichten(&pc, drive.path()).unwrap();
        assert!(!e.schon_bekannt);
        let erkennung = std::fs::read_to_string(drive.path().join(ERKENNUNG)).unwrap();
        assert_eq!(
            erkennung,
            format!("{{\n  \"id\": \"{}\",\n  \"schema\": 1\n}}\n", e.id)
        );
        assert_eq!(einlesen(&pc, e.id).unwrap().neu.len(), 2);
        assert!(
            einlesen(&pc, e.id).unwrap().neu.is_empty(),
            "a second scan finds nothing new"
        );
        assert_eq!(
            einrichten(&pc, drive.path()).unwrap(),
            Eingerichtet {
                id: e.id,
                schon_bekannt: true
            }
        );

        // Drive has brought the folder, but not yet the PDF.
        let (_l, laptop) = zweites_geraet(&pc);
        let drive2 = tempfile::tempdir().unwrap();
        std::fs::copy(drive.path().join(ERKENNUNG), drive2.path().join(ERKENNUNG)).unwrap();
        datei(drive2.path(), "00_Inbox/notiz.md", "# ohne Kopf");
        let e2 = einrichten(&laptop, drive2.path()).unwrap();
        assert_eq!(
            e2,
            Eingerichtet {
                id: e.id,
                schon_bekannt: true
            }
        );
        let liste = nach_pfad(&laptop, e.id);
        assert!(!liste["T3/Blatt 5.pdf"].da, "kommt noch");
        assert!(liste["00_Inbox/notiz.md"].da);
        assert_eq!(
            einlesen(&laptop, e.id).unwrap().neu,
            Vec::<Id>::new(),
            "the missing file is not taken for a new or moved one"
        );
        assert_eq!(
            std::fs::read_to_string(drive2.path().join("00_Inbox/notiz.md")).unwrap(),
            "# ohne Kopf"
        );
    }

    /// Measures the scan of a large folder (`cargo test -p lern-core --release scan_speed -- --ignored --nocapture`).
    #[test]
    #[ignore]
    fn scan_speed() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let n: usize = std::env::var("SCAN_N")
            .ok()
            .and_then(|t| t.parse().ok())
            .unwrap_or(20_000);
        for i in 0..n {
            datei(
                drive.path(),
                &format!("f{}/u{}/d{i}.pdf", i % 40, i % 7),
                "x",
            );
        }
        let e = einrichten(&v, drive.path()).unwrap();
        let t = std::time::Instant::now();
        let r = einlesen(&v, e.id).unwrap();
        eprintln!(
            "first scan of {n} files: {:?} ({} new)",
            t.elapsed(),
            r.neu.len()
        );
        let t = std::time::Instant::now();
        let r = einlesen(&v, e.id).unwrap();
        eprintln!("second scan: {:?} ({} new)", t.elapsed(), r.neu.len());
        let t = std::time::Instant::now();
        let l = dateien(&v, e.id).unwrap();
        eprintln!("list of {} files: {:?}", l.len(), t.elapsed());
    }

    /// SY1: Drive and the memory take their time side by side (before: one after the other, the
    /// sum), and each step's time is in the result for the log.
    #[cfg(unix)]
    #[test]
    fn drive_and_memory_run_side_by_side_and_report_their_times() {
        use std::os::unix::fs::PermissionsExt;
        let git = |dir: &Path, args: &[&str]| {
            let ok = std::process::Command::new("git")
                .args(args)
                .current_dir(dir)
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        let tmp = tempfile::tempdir().unwrap();
        let remote = tmp.path().join("remote.git");
        std::fs::create_dir(&remote).unwrap();
        git(&remote, &["init", "--bare", "-q"]);
        let root = tmp.path().join("vault");
        let v = Vault::init(&root).unwrap();
        v.set_device("pc").unwrap();
        git(&root, &["init", "-q"]);
        git(&root, &["config", "user.name", "t"]);
        git(&root, &["config", "user.email", "t@example.invalid"]);
        git(&root, &["config", "commit.gpgsign", "false"]);
        git(
            &root,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        // The commit of the memory step takes 3 s, and so does Drive. Side by side that is 3 s
        // plus the rest of the sync, one after the other at least 6 s. With 1 s each the gap was
        // too small: a busy CI runner measured 2.2 and 2.5 s for the parallel run.
        let hook = root.join(".git/hooks/pre-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\nsleep 3\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        drive_befehl_setzen(&v, &["sleep".into(), "3".into()]).unwrap();
        let t = std::time::Instant::now();
        let a = abgleichen(&v, None);
        let dauer = t.elapsed();
        assert!(a.fehler.is_empty(), "{:?}", a.fehler);
        assert!(
            dauer < std::time::Duration::from_millis(5000),
            "side by side, not 6 s: {dauer:?}"
        );
        let ms = |n: &str| a.zeiten.iter().find(|z| z.schritt == n).unwrap().ms;
        assert!(
            ms("drive") >= 3000 && ms("gedaechtnis") >= 3000,
            "{:?}",
            a.zeiten
        );
        assert!(a.zeiten.iter().any(|z| z.schritt == "einlesen"));
    }

    /// SY1: the scan of a big folder stays fast (measured: 20 000 files in 0.3 s in release).
    #[test]
    fn scanning_five_thousand_files_stays_within_a_generous_limit() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        for i in 0..5000 {
            datei(
                drive.path(),
                &format!("f{}/u{}/d{i}.pdf", i % 40, i % 7),
                "x",
            );
        }
        let e = einrichten(&v, drive.path()).unwrap();
        let t = std::time::Instant::now();
        assert_eq!(einlesen(&v, e.id).unwrap().neu.len(), 5000);
        let erst = t.elapsed();
        let t = std::time::Instant::now();
        assert!(einlesen(&v, e.id).unwrap().neu.is_empty());
        let zweit = t.elapsed();
        let grenze = std::time::Duration::from_secs(15);
        assert!(erst < grenze && zweit < grenze, "{erst:?} / {zweit:?}");
    }

    /// #2439: the replayed memory is kept per log state; any new event (a file found, moved, an
    /// own note written through the log) gives a new state, so the search never shows an old one.
    #[test]
    fn the_kept_memory_follows_every_change_of_the_log() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/a.md", "x");
        let e = einrichten(&v, drive.path()).unwrap();
        einlesen(&v, e.id).unwrap();
        let erst = stand_von(&v, e.id).unwrap();
        assert!(Arc::ptr_eq(&erst, &stand_von(&v, e.id).unwrap()));
        let pfade = |v: &Vault| -> Vec<String> {
            dateien_auf_geraet(v, None, Some("T3"), Some(&["md"]))
                .unwrap()
                .into_iter()
                .map(|(_, d)| d.pfad)
                .collect()
        };
        assert_eq!(pfade(&v), ["T3/a.md"]);
        datei(drive.path(), "T3/b.md", "y");
        einlesen(&v, e.id).unwrap();
        assert!(!Arc::ptr_eq(&erst, &stand_von(&v, e.id).unwrap()));
        assert_eq!(pfade(&v), ["T3/a.md", "T3/b.md"]);
        let b = dateien(&v, e.id).unwrap()[1].kennung;
        std::fs::create_dir(drive.path().join("T4")).unwrap();
        verschieben(&v, e.id, b, "T4/b.md").unwrap();
        assert_eq!(pfade(&v), ["T3/a.md"]);
    }

    /// #2439: the note search of a whiteboard over 5 000 known files answers from memory; measured
    /// 2.7 ms (one Cortex) and 15 ms (all) in release, the limit is generous for debug builds.
    #[test]
    fn the_note_search_over_five_thousand_files_stays_fast() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        for i in 0..5000 {
            datei(drive.path(), &format!("F{}/d{i}.md", i % 20), "x");
        }
        let e = einrichten(&v, drive.path()).unwrap();
        einlesen(&v, e.id).unwrap();
        dateien_auf_geraet(&v, None, Some("F3"), Some(&["md"])).unwrap();
        let t = std::time::Instant::now();
        let treffer = dateien_auf_geraet(&v, None, Some("F3"), Some(&["md"])).unwrap();
        let dauer = t.elapsed();
        assert_eq!(treffer.len(), 250);
        assert!(dauer < std::time::Duration::from_millis(500), "{dauer:?}");
    }

    /// #2439: text_lesen and lies use the LRU file cache and invalidate on own writes, moves,
    /// conflicts, and external changes.
    #[test]
    fn file_reads_cache_and_invalidate_on_write_move_and_external_change() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/notiz.md", "alt");
        datei(drive.path(), "T3/bild.bin", "0123456789");
        std::fs::create_dir(drive.path().join("T4")).unwrap();
        let e = einrichten(&v, drive.path()).unwrap();
        einlesen(&v, e.id).unwrap();
        let liste = nach_pfad(&v, e.id);
        let md_id = liste["T3/notiz.md"].kennung;
        let bin_id = liste["T3/bild.bin"].kennung;
        let md_pfad = drive.path().join("T3/notiz.md");
        let bin_pfad = drive.path().join("T3/bild.bin");

        assert_eq!(text_lesen(&v, e.id, md_id).unwrap(), "alt");
        assert!(crate::datei_cache::global_enthaelt(&md_pfad));
        // Own write via text_schreiben invalidates immediately and serves fresh text.
        text_schreiben(&v, e.id, md_id, "alt", "neu").unwrap();
        assert!(!crate::datei_cache::global_enthaelt(&md_pfad));
        assert_eq!(text_lesen(&v, e.id, md_id).unwrap(), "neu");
        assert!(crate::datei_cache::global_enthaelt(&md_pfad));

        // External write invalidates cache on conflict and on next read.
        crate::atomic::write_atomic(&md_pfad, b"extern").unwrap();
        assert!(text_schreiben(&v, e.id, md_id, "neu", "konflikt").is_err());
        assert!(!crate::datei_cache::global_enthaelt(&md_pfad));
        assert_eq!(text_lesen(&v, e.id, md_id).unwrap(), "extern");

        // Moving invalidates the old path; reading the new path works.
        verschieben(&v, e.id, md_id, "T4/notiz.md").unwrap();
        assert!(!crate::datei_cache::global_enthaelt(&md_pfad));
        assert_eq!(text_lesen(&v, e.id, md_id).unwrap(), "extern");

        // Binary read caches and invalidates when external change is signalled.
        assert_eq!(lies(&v, e.id, bin_id).unwrap(), b"0123456789");
        assert!(crate::datei_cache::global_enthaelt(&bin_pfad));
        crate::datei_cache::ungueltig(&bin_pfad);
        assert!(!crate::datei_cache::global_enthaelt(&bin_pfad));
        std::fs::write(&bin_pfad, b"abcdefghij123").unwrap();
        assert_eq!(lies(&v, e.id, bin_id).unwrap(), b"abcdefghij123");
    }

    /// #2439: reproducible Vorher/Nachher timing measurement on 5 000 files. Run with:
    /// `cargo test -p lern-core --release --lib dateien::tests::pf1_benchmark_vorher_nachher -- --ignored --nocapture`
    #[test]
    #[ignore = "measures time"]
    fn pf1_benchmark_vorher_nachher() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        for i in 0..5000 {
            datei(
                drive.path(),
                &format!("F{}/d{i}.md", i % 20),
                &format!("# Notiz {i}\n{}", "Inhalt der Physik-Notiz. ".repeat(40)),
            );
        }
        let e = einrichten(&v, drive.path()).unwrap();
        einlesen(&v, e.id).unwrap();
        let log = ereignisse(&v).unwrap();

        // 1) MD search BEFORE (replaying stand from log + rebuilding HashMap + stat on every call)
        let t = std::time::Instant::now();
        for _ in 0..5 {
            let s = stand(&log.events, e.id);
            let mut m: HashMap<&str, Id> = HashMap::new();
            for (id, d) in &s.dateien {
                m.entry(d.pfad.as_str()).or_insert(*id);
            }
            let mut out = Vec::new();
            for (p, id) in m {
                if p.starts_with("F3/") && p.ends_with(".md") && drive.path().join(p).is_file() {
                    out.push((id, p));
                }
            }
            out.sort_by(|a, b| a.1.cmp(b.1));
            assert_eq!(out.len(), 250);
        }
        let suche_vorher_1c = t.elapsed() / 5;

        let t = std::time::Instant::now();
        for _ in 0..5 {
            let s = stand(&log.events, e.id);
            let mut m: HashMap<&str, Id> = HashMap::new();
            for (id, d) in &s.dateien {
                m.entry(d.pfad.as_str()).or_insert(*id);
            }
            let mut out = Vec::new();
            for (p, id) in m {
                if p.ends_with(".md") && drive.path().join(p).is_file() {
                    out.push((id, p));
                }
            }
            out.sort_by(|a, b| a.1.cmp(b.1));
            assert_eq!(out.len(), 5000);
        }
        let suche_vorher_alle = t.elapsed() / 5;

        // 2) MD search AFTER (`dateien_auf_geraet` with cached `Arc<Stand>` + precomputed `pfade`)
        let _ = dateien_auf_geraet(&v, None, Some("F3"), Some(&["md"])).unwrap();
        let t = std::time::Instant::now();
        for _ in 0..5 {
            let r = dateien_auf_geraet(&v, None, Some("F3"), Some(&["md"])).unwrap();
            assert_eq!(r.len(), 250);
        }
        let suche_nachher_1c = t.elapsed() / 5;

        let t = std::time::Instant::now();
        for _ in 0..5 {
            let r = dateien_auf_geraet(&v, None, None, Some(&["md"])).unwrap();
            assert_eq!(r.len(), 5000);
        }
        let suche_nachher_alle = t.elapsed() / 5;

        // 3) Reopening a file (50 iterations): uncached `stand()` + `fs::read` vs cached `text_lesen`
        let erste = dateien_auf_geraet(&v, None, Some("F3"), Some(&["md"])).unwrap()[0]
            .1
            .kennung;
        let t = std::time::Instant::now();
        for _ in 0..20 {
            let s = stand(&log.events, e.id);
            let p = drive.path().join(&s.dateien[&erste].pfad);
            let txt = std::fs::read_to_string(&p).unwrap();
            assert!(!txt.is_empty());
        }
        let lesen_vorher = t.elapsed() / 20;

        let _ = text_lesen(&v, e.id, erste).unwrap();
        let t = std::time::Instant::now();
        for _ in 0..20 {
            let txt = text_lesen(&v, e.id, erste).unwrap();
            assert!(!txt.is_empty());
        }
        let lesen_nachher = t.elapsed() / 20;

        // 4) Whiteboard card creation backend (`karte_anlegen`) with 5 000 files in the vault
        schalter_setzen(&v, e.id, "F3", Schalter::Cortex, true).unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-18T12:00:00+01:00").unwrap();
        let wb = crate::bretter::whiteboards::anlegen(&v, "F3", jetzt).unwrap();
        let t = std::time::Instant::now();
        let _ = crate::bretter::kacheln::karte_anlegen(&v, &wb.id, 10.0, 10.0, jetzt).unwrap();
        let karte_backend = t.elapsed();

        println!("PF1 Benchmark (5 000 Dateien, release):");
        println!("  MD-Suche (1 Cortex, 250 Treffer): vorher {suche_vorher_1c:.2?} -> nachher {suche_nachher_1c:.2?}");
        println!("  MD-Suche (alle, 5 000 Treffer):   vorher {suche_vorher_alle:.2?} -> nachher {suche_nachher_alle:.2?}");
        println!("  Datei erneut öffnen (text_lesen): vorher {lesen_vorher:.2?} -> nachher {lesen_nachher:.2?}");
        println!(
            "  Kachel-Anlage (Backend allein):   {karte_backend:.2?} (UI optimistisch: < 1 ms)"
        );
    }
    #[test]
    fn hidden_files_and_symlinks_are_not_read() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "a/x.pdf", "1");
        datei(drive.path(), ".versteckt/y.pdf", "2");
        datei(drive.path(), "a/.~lock.x#", "3");
        #[cfg(unix)]
        std::os::unix::fs::symlink(drive.path(), drive.path().join("a/schleife")).unwrap();
        let e = einrichten(&v, drive.path()).unwrap();
        let r = einlesen(&v, e.id).unwrap();
        assert_eq!(r.gesamt, 1);
        assert_eq!(nach_pfad(&v, e.id).keys().collect::<Vec<_>>(), ["a/x.pdf"]);
    }

    #[test]
    fn an_unreadable_recognition_file_is_never_replaced() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), ERKENNUNG, "<<<<<<< konflikt");
        assert!(einrichten(&v, drive.path()).is_err());
        assert_eq!(
            std::fs::read_to_string(drive.path().join(ERKENNUNG)).unwrap(),
            "<<<<<<< konflikt"
        );
        datei(
            drive.path(),
            ERKENNUNG,
            &format!("{{\"id\":\"{}\",\"schema\":2}}", Id::new()),
        );
        assert!(matches!(
            einrichten(&v, drive.path()),
            Err(Error::SchemaTooNew { found: 2, .. })
        ));
    }

    #[test]
    fn two_devices_scanning_before_a_sync_give_a_file_the_same_id() {
        let (_g, pc) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "a/x.pdf", "pdf");
        let id = einrichten(&pc, drive.path()).unwrap().id;
        let (_l, laptop) = zweites_geraet(&pc);
        einrichten(&laptop, drive.path()).unwrap();
        let a = einlesen(&pc, id).unwrap().neu;
        let b = einlesen(&laptop, id).unwrap().neu;
        assert_eq!(a, b);
        assert_eq!(a.len(), 1);
    }

    #[test]
    fn a_move_on_disk_keeps_id_kind_and_cortex() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "00_Inbox/Blatt 5.pdf", "pdf");
        datei(drive.path(), "T3/alt.pdf", "anders");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        let k = nach_pfad(&v, id)["00_Inbox/Blatt 5.pdf"].kennung;
        assert!(einordnen(&v, id, k, "quatsch", None).is_err());
        assert!(
            einordnen(&v, id, k, "skript", Some("00_Inbox")).is_err(),
            "not a Cortex"
        );
        einordnen(&v, id, k, "uebungsblatt", Some("T3")).unwrap();

        std::fs::rename(
            drive.path().join("00_Inbox/Blatt 5.pdf"),
            drive.path().join("T3/Blatt 5.pdf"),
        )
        .unwrap();
        let r = einlesen(&v, id).unwrap();
        assert_eq!((r.verschoben, r.neu.len()), (1, 0));
        let d = &nach_pfad(&v, id)["T3/Blatt 5.pdf"];
        assert_eq!(
            (d.kennung, d.art.as_deref(), d.cortex.as_deref()),
            (k, Some("uebungsblatt"), Some("T3"))
        );
    }

    #[test]
    fn reclassifying_without_origin_keeps_existing_herkunft() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Skript.pdf", "pdf");
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        einlesen(&v, id).unwrap();
        let k = nach_pfad(&v, id)["T3/Skript.pdf"].kennung;
        claude_uebernehmen(
            &v,
            id,
            k,
            "notiz",
            Some("Prof. Huber, Skriptum WS 25"),
            false,
        )
        .unwrap();

        einordnen(&v, id, k, "skript", Some("T3")).unwrap();
        let d = &nach_pfad(&v, id)["T3/Skript.pdf"];
        assert_eq!(d.art.as_deref(), Some("skript"));
        assert_eq!(d.herkunft.as_deref(), Some("Prof. Huber, Skriptum WS 25"));
    }

    #[test]
    fn a_file_changed_after_the_first_scan_keeps_its_id_when_renamed_by_hand() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "00_Inbox/notiz.md", "kurz");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let k = nach_pfad(&v, id)["00_Inbox/notiz.md"].kennung;
        einordnen(&v, id, k, "notiz", None).unwrap();

        // Written in the editor: other size and time, same path.
        let p = drive.path().join("00_Inbox/notiz.md");
        std::fs::write(&p, "viel länger als vorher").unwrap();
        let spaeter = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        std::fs::File::options()
            .write(true)
            .open(&p)
            .unwrap()
            .set_modified(spaeter)
            .unwrap();
        einlesen(&v, id).unwrap();

        std::fs::rename(&p, drive.path().join("00_Inbox/umbenannt.md")).unwrap();
        let r = einlesen(&v, id).unwrap();
        assert_eq!((r.verschoben, r.neu.len()), (1, 0));
        let liste = nach_pfad(&v, id);
        assert_eq!(liste.len(), 1, "no ghost entry left behind");
        let d = &liste["00_Inbox/umbenannt.md"];
        assert_eq!((d.kennung, d.art.as_deref()), (k, Some("notiz")));
    }

    #[test]
    fn partial_files_of_a_running_sync_are_not_read() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "a/x.pdf", "1");
        datei(drive.path(), "a/y.pdf.partial", "2");
        let e = einrichten(&v, drive.path()).unwrap();
        assert_eq!(einlesen(&v, e.id).unwrap().gesamt, 1);
        assert_eq!(nach_pfad(&v, e.id).keys().collect::<Vec<_>>(), ["a/x.pdf"]);
    }

    #[test]
    fn reading_in_reports_files_done_of_files_listed() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "a/x.pdf", "1");
        datei(drive.path(), "a/b/y.pdf", "2");
        datei(drive.path(), "z.md", "3");
        let e = einrichten(&v, drive.path()).unwrap();
        let mut gesehen = Vec::new();
        einlesen_mit(&v, e.id, &mut |f, g| gesehen.push((f, g))).unwrap();
        assert_eq!(gesehen, [(0, 3), (1, 3), (2, 3), (3, 3)]);
    }

    #[test]
    fn the_switch_of_moving_is_inherited_from_the_top_level() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "x.pdf", "x");
        datei(drive.path(), "b/y.pdf", "y");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let k = nach_pfad(&v, id)["x.pdf"].kennung;
        assert!(schalter_setzen(&v, id, "", Schalter::Cortex, true).is_err());
        schalter_setzen(&v, id, "", Schalter::Verschieben, true).unwrap();
        assert!(schalter(&v, id, "b").unwrap().verschieben, "inherited");
        verschieben(&v, id, k, "b/x.pdf").unwrap();
        assert_eq!(nach_pfad(&v, id)["b/x.pdf"].kennung, k);
    }

    #[test]
    fn the_user_always_moves_and_never_overwrites() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "a/sub/x.pdf", "x");
        datei(drive.path(), "b/y.pdf", "y");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let k = nach_pfad(&v, id)["a/sub/x.pdf"].kennung;
        assert!(!schalter(&v, id, "a/sub").unwrap().verschieben);
        verschieben(&v, id, k, "a/x.pdf").unwrap();
        verschieben(&v, id, k, "a/sub/x.pdf").unwrap();

        schalter_setzen(&v, id, "a", Schalter::Verschieben, true).unwrap();
        assert!(schalter(&v, id, "a/sub").unwrap().verschieben, "inherited");
        assert!(verschieben(&v, id, k, "b/y.pdf").is_err(), "target exists");
        assert!(verschieben(&v, id, k, "../x.pdf").is_err());
        assert!(verschieben(&v, id, k, "c/x.pdf").is_err(), "no such folder");
        verschieben(&v, id, k, "b/x.pdf").unwrap();
        assert!(drive.path().join("b/x.pdf").is_file());
        assert!(!drive.path().join("a/sub/x.pdf").exists());
        assert_eq!(nach_pfad(&v, id)["b/x.pdf"].kennung, k);
        assert_eq!(
            einlesen(&v, id).unwrap(),
            Einlesen {
                gesamt: 2,
                neu: vec![],
                verschoben: 0
            },
            "the moves were recorded, none is found again"
        );

        schalter_setzen(&v, id, "a/sub", Schalter::Verschieben, false).unwrap();
        assert!(
            !schalter(&v, id, "a/sub").unwrap().verschieben,
            "own setting wins"
        );
        assert!(schalter(&v, id, "a").unwrap().verschieben);
    }

    #[test]
    fn cortex_on_creates_folders_and_off_deletes_nothing() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Skript.pdf", "s");
        let id = einrichten(&v, drive.path()).unwrap().id;
        let vorher = schalter(&v, id, "T3").unwrap();
        assert_eq!(
            vorher,
            OrdnerSchalter {
                cortex: false,
                lesen: true,
                ablegen: false,
                verschieben: false
            }
        );

        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        assert!(schalter(&v, id, "T3").unwrap().cortex);
        assert!(
            !schalter(&v, id, "T3/Lektionen").unwrap().cortex,
            "not inherited"
        );
        for o in CORTEX_ORDNER {
            assert!(drive.path().join("T3").join(o).is_dir());
        }
        schalter_setzen(&v, id, "T3", Schalter::Cortex, false).unwrap();
        assert!(!schalter(&v, id, "T3").unwrap().cortex);
        for o in CORTEX_ORDNER {
            assert!(drive.path().join("T3").join(o).is_dir());
        }
        assert!(drive.path().join("T3/Skript.pdf").is_file());
        assert!(schalter_setzen(&v, id, "T3/Lektionen", Schalter::Cortex, true).is_err());
        assert!(schalter_setzen(&v, id, "fehlt", Schalter::Lesen, false).is_err());
    }

    #[test]
    fn several_vaults_side_by_side_and_removing_deletes_nothing() {
        let (_g, v) = geraet("pc");
        let uni = tempfile::tempdir().unwrap();
        let onyx = tempfile::tempdir().unwrap();
        datei(onyx.path(), "boox/a.pdf", "a");
        let a = einrichten(&v, uni.path()).unwrap().id;
        let b = einrichten(&v, onyx.path()).unwrap().id;
        assert_ne!(a, b);
        einlesen(&v, b).unwrap();
        assert_eq!(vaults(&v).unwrap().len(), 2);
        assert!(dateien(&v, a).unwrap().is_empty());

        entfernen(&v, b).unwrap();
        assert_eq!(
            vaults(&v).unwrap().iter().map(|d| d.id).collect::<Vec<_>>(),
            [a]
        );
        assert!(onyx.path().join(ERKENNUNG).is_file());
        assert!(onyx.path().join("boox/a.pdf").is_file());
        let wieder = einrichten(&v, onyx.path()).unwrap();
        assert_eq!(
            wieder,
            Eingerichtet {
                id: b,
                schon_bekannt: false
            }
        );
        assert_eq!(dateien(&v, b).unwrap().len(), 1, "the memory stayed");
    }
    #[test]
    fn the_rule_proposes_kind_and_cortex_from_folder_and_file_name() {
        let c = ["T3", "09-Theoretische Physik III"];
        let fall = |pfad| vorschlagen(pfad, &c);
        assert_eq!(fall("T3/Blatt 5.pdf"), ("uebungsblatt", Some("T3".into())));
        assert_eq!(
            fall("00_Inbox/T3 Lösung Blatt 5.pdf"),
            ("uebungsblatt", Some("T3".into()))
        );
        assert_eq!(
            fall("T3/Problem 1a Lösung.pdf"),
            ("uebungsblatt", Some("T3".into()))
        );
        assert_eq!(
            fall("T3/Blatt 3 Loesung.pdf"),
            ("uebungsblatt", Some("T3".into()))
        );
        assert_eq!(
            fall("T3/Musterlösung.pdf"),
            ("uebungsblatt", Some("T3".into()))
        );
        assert_eq!(
            fall("T3/Exercise 2 Solution.pdf"),
            ("uebungsblatt", Some("T3".into()))
        );
        assert_eq!(
            fall("T3/Klausur 2024 Lösung.pdf"),
            ("altpruefung", Some("T3".into()))
        );
        assert_eq!(fall("00_Inbox/Blatt 5.pdf"), ("uebungsblatt", None));
        assert_eq!(
            fall("00_Inbox/WT3 Skript.pdf"),
            ("skript", None),
            "word only"
        );
        assert_eq!(
            fall("09-Theoretische Physik III/Altprüfungen/2019.pdf"),
            ("altpruefung", Some("09-Theoretische Physik III".into()))
        );
        assert_eq!(
            fall("T3/Lektionen/Welle.md"),
            ("lektion", Some("T3".into()))
        );
        assert_eq!(
            fall("T3/Whiteboards/a/Welle.json"),
            ("whiteboard", Some("T3".into()))
        );
        assert_eq!(
            fall("T3/Whiteboards/Neue Karte.md"),
            ("notiz", Some("T3".into())),
            "a new card (0.8.9)"
        );
        assert_eq!(
            fall("Inbox/Lektionen/Welle.md"),
            ("notiz", None),
            "only the place in a Cortex makes an app kind"
        );
        assert_eq!(fall("onyx/Mitschrift 3.pdf"), ("notiz", None));
        assert_eq!(fall("onyx/gedanken.md"), ("notiz", None));
        assert_eq!(fall("onyx/foto.jpg"), ("sonstiges", None));
    }

    #[test]
    fn agreeing_or_changing_a_proposal_records_which_and_leaves_the_file() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Blatt 5.pdf", "pdf");
        datei(drive.path(), "T3/Notizen.pdf", "anders");
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        einlesen(&v, id).unwrap();
        let offen = vorschlaege(&v, id).unwrap();
        assert_eq!(offen.len(), 2);
        let blatt = offen.iter().find(|p| p.pfad == "T3/Blatt 5.pdf").unwrap();
        assert_eq!(
            (blatt.art.as_str(), blatt.cortex.as_deref()),
            ("uebungsblatt", Some("T3"))
        );
        let notizen = offen.iter().find(|p| p.pfad == "T3/Notizen.pdf").unwrap();

        vorschlag_uebernehmen(&v, id, blatt.kennung, "uebungsblatt", Some("T3")).unwrap();
        vorschlag_uebernehmen(&v, id, notizen.kennung, "buch", Some("T3")).unwrap();
        assert!(vorschlaege(&v, id).unwrap().is_empty());
        // Already filed: no proposal was shown, so none is recorded.
        vorschlag_uebernehmen(&v, id, blatt.kennung, "uebungsblatt", Some("T3")).unwrap();
        let wie: Vec<_> = ereignisse(&v)
            .unwrap()
            .events
            .iter()
            .filter_map(|e| text(e, "vorschlag").map(str::to_string))
            .collect();
        assert_eq!(wie, ["bestaetigt", "geaendert"]);
        assert!(drive.path().join("T3/Blatt 5.pdf").is_file());
        assert_eq!(
            nach_pfad(&v, id)["T3/Notizen.pdf"].art.as_deref(),
            Some("buch")
        );
    }

    #[test]
    fn agreeing_to_all_of_a_folder_files_each_and_logs_each() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Blatt 5.pdf", "pdf");
        datei(drive.path(), "T3/Skript.pdf", "skript");
        datei(drive.path(), "T3/Alt/Klausur.pdf", "alt");
        datei(drive.path(), "Inbox/x.md", "x");
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        einlesen(&v, id).unwrap();
        let vorher = vorschlaege(&v, id).unwrap();

        assert_eq!(alle_zustimmen(&v, id, Some("T3")).unwrap(), 2);
        let offen: Vec<_> = vorschlaege(&v, id)
            .unwrap()
            .into_iter()
            .map(|p| p.pfad)
            .collect();
        assert_eq!(
            offen,
            ["Inbox/x.md", "T3/Alt/Klausur.pdf"],
            "only that folder"
        );
        let liste = nach_pfad(&v, id);
        let blatt = vorher.iter().find(|p| p.pfad == "T3/Blatt 5.pdf").unwrap();
        assert_eq!(
            (
                liste["T3/Blatt 5.pdf"].art.as_deref(),
                liste["T3/Blatt 5.pdf"].cortex.as_deref()
            ),
            (Some(blatt.art.as_str()), blatt.cortex.as_deref())
        );

        assert_eq!(alle_zustimmen(&v, id, None).unwrap(), 2);
        assert!(vorschlaege(&v, id).unwrap().is_empty());
        let wie = ereignisse(&v)
            .unwrap()
            .events
            .iter()
            .filter(|e| text(e, "vorschlag") == Some("bestaetigt"))
            .count();
        assert_eq!(wie, 4, "one entry per file");
        assert!(drive.path().join("T3/Blatt 5.pdf").is_file());
    }

    #[test]
    fn a_note_created_in_the_app_is_a_note_and_not_new() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("04-Optik")).unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "04-Optik", Schalter::Cortex, true).unwrap();
        let pfad = "04-Optik/Brewster-Winkel Übung.md";
        let neu = notiz_anlegen(&v, id, pfad).unwrap();
        let d = &nach_pfad(&v, id)[pfad];
        assert_eq!((d.kennung, d.art.as_deref()), (neu, Some("notiz")));
        assert_eq!(
            d.cortex.as_deref(),
            Some("04-Optik"),
            "keeps the Cortex of its folder"
        );
        assert!(vorschlaege(&v, id).unwrap().is_empty());
    }

    #[test]
    fn a_file_without_a_cortex_in_its_path_gets_the_one_of_its_siblings_by_name() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Blatt 4.pdf", "4");
        datei(drive.path(), "WT3/Blatt 4.pdf", "w4");
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        einlesen(&v, id).unwrap();
        let alt = nach_pfad(&v, id)["T3/Blatt 4.pdf"].kennung;
        einordnen(&v, id, alt, "uebungsblatt", Some("T3")).unwrap();
        datei(drive.path(), "00_Inbox/Blatt 5.pdf", "5");
        datei(drive.path(), "00_Inbox/Skript 5.pdf", "s");
        einlesen(&v, id).unwrap();
        let wie: BTreeMap<_, _> = vorschlaege(&v, id)
            .unwrap()
            .into_iter()
            .map(|p| (p.pfad, (p.art, p.cortex)))
            .collect();
        assert_eq!(
            wie["00_Inbox/Blatt 5.pdf"],
            ("uebungsblatt".into(), Some("T3".into()))
        );
        assert_eq!(wie["00_Inbox/Skript 5.pdf"].1, None, "other name");

        // Two Cortexe with the same pattern: no guess.
        schalter_setzen(&v, id, "WT3", Schalter::Cortex, true).unwrap();
        let w4 = nach_pfad(&v, id)["WT3/Blatt 4.pdf"].kennung;
        einordnen(&v, id, w4, "uebungsblatt", Some("WT3")).unwrap();
        let blatt5 = vorschlaege(&v, id)
            .unwrap()
            .into_iter()
            .find(|p| p.pfad == "00_Inbox/Blatt 5.pdf")
            .unwrap();
        assert_eq!(blatt5.cortex, None);
    }

    #[test]
    fn the_unattended_sync_never_pushes_from_a_live_copy() {
        let git = |dir: &Path, args: &[&str]| {
            let ok = std::process::Command::new("git")
                .args(args)
                .current_dir(dir)
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        let tmp = tempfile::tempdir().unwrap();
        let remote = tmp.path().join("remote.git");
        std::fs::create_dir(&remote).unwrap();
        git(&remote, &["init", "--bare", "-q"]);
        let root = tmp.path().join("vault");
        let v = Vault::init(&root).unwrap();
        v.set_device("pc").unwrap();
        git(&root, &["init", "-q"]);
        git(
            &root,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        drive_befehl_setzen(&v, &[]).unwrap();
        let im_remote = || {
            std::process::Command::new("git")
                .args(["log", "--all", "--oneline"])
                .current_dir(&remote)
                .output()
                .unwrap()
                .stdout
        };

        // A test instance of the app on a copy without the live mark.
        let a = abgleichen(&v, Some(true));
        assert!(im_remote().is_empty(), "nothing reached the remote");
        assert_eq!(a.gedaechtnis_aus, Some(crate::sync::AutoAus::Testinstanz));
        assert!(a.fehler.is_empty(), "a guard is no error: {:?}", a.fehler);

        std::fs::write(tmp.path().join(crate::sync::LIVE_MARKE), "/echter/vault\n").unwrap();
        let b = abgleichen(&v, Some(false));
        assert!(im_remote().is_empty(), "nothing reached the remote");
        assert_eq!(b.gedaechtnis_aus, Some(crate::sync::AutoAus::LiveKopie));
        assert!(b.fehler.is_empty(), "{:?}", b.fehler);
    }

    #[test]
    fn a_sync_runs_every_step_even_when_one_fails() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let quelle = tempfile::tempdir().unwrap();
        datei(quelle.path(), "Blatt 5.pdf", "pdf");
        std::fs::create_dir(drive.path().join("00_Inbox")).unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;
        assert_eq!(drive_befehl(&v), DRIVE_STANDARD);

        // The test's Drive: copies one file into the folder.
        let kopie = [
            "cp".to_string(),
            quelle.path().join("Blatt 5.pdf").display().to_string(),
            drive.path().join("00_Inbox").display().to_string(),
        ];
        drive_befehl_setzen(&v, &kopie).unwrap();
        let a = abgleichen(&v, None);
        assert_eq!(
            a.neu
                .iter()
                .map(|p| (p.vault, p.pfad.as_str(), p.art.as_str()))
                .collect::<Vec<_>>(),
            [(id, "00_Inbox/Blatt 5.pdf", "uebungsblatt")]
        );
        assert_eq!(
            a.fehler
                .iter()
                .map(|f| f.schritt.as_str())
                .collect::<Vec<_>>(),
            ["gedaechtnis"],
            "the temp vault has no git"
        );
        assert_eq!(abgleich_lesen(&v).zuletzt.as_deref(), Some(a.zeit.as_str()));

        // No network: Drive fails, the folder is read anyway.
        drive_befehl_setzen(&v, &["false".to_string()]).unwrap();
        datei(drive.path(), "00_Inbox/Skript.pdf", "s");
        let b = abgleichen(&v, None);
        assert_eq!(b.fehler[0].schritt, "drive");
        assert_eq!(b.neu.len(), 1);
        drive_befehl_setzen(&v, &["gibt-es-nicht-xyz".to_string()]).unwrap();
        assert_eq!(abgleichen(&v, None).fehler[0].schritt, "drive");

        // An empty command switches the step off.
        drive_befehl_setzen(&v, &[]).unwrap();
        assert!(abgleichen(&v, None)
            .fehler
            .iter()
            .all(|f| f.schritt != "drive"));
    }

    #[test]
    fn sync_errors_are_classified_and_translated_into_plain_german() {
        let f = fehler_einordnen(
            "drive",
            "Get \"https://www.googleapis.com/drive/v3/files\": dial tcp: lookup www.googleapis.com: no such host",
        );
        assert_eq!(f.ursache, AbgleichUrsache::KeinNetz);
        assert_eq!(f.grund, "Keine Verbindung zum Internet.");
        assert!(f.text.contains("no such host"));

        assert_eq!(
            fehler_einordnen(
                "gedaechtnis",
                "fatal: unable to access 'https://github.com/example/repo.git/': Could not resolve host: github.com"
            )
            .ursache,
            AbgleichUrsache::KeinNetz
        );
        assert_eq!(
            fehler_einordnen("drive", "kein Netz").ursache,
            AbgleichUrsache::KeinNetz
        );

        let abgelaufen = fehler_einordnen(
            "drive",
            "oauth2: cannot fetch token: invalid_grant: Token has been expired or revoked.",
        );
        assert_eq!(abgelaufen.ursache, AbgleichUrsache::AnmeldungAbgelaufen);
        assert_eq!(abgelaufen.grund, "Anmeldung bei Google abgelaufen.");
        assert!(abgelaufen
            .schritt_danach
            .contains("Einstellungen › Dateien"));

        assert_eq!(
            fehler_einordnen("drive", "googleapi: Error 401: Invalid Credentials").ursache,
            AbgleichUrsache::AnmeldungAbgelaufen
        );
        assert_eq!(
            fehler_einordnen("gedaechtnis", "The requested URL returned error: 401").ursache,
            AbgleichUrsache::AnmeldungAbgelaufen
        );

        let git_auth = fehler_einordnen("gedaechtnis", "fatal: Authentication failed for remote");
        assert_eq!(git_auth.ursache, AbgleichUrsache::AnmeldungAbgelaufen);
        assert!(git_auth.schritt_danach.contains("Einstellungen › Daten"));

        let fehlt = fehler_einordnen(
            "drive",
            "ERROR : : error reading destination root directory: directory not found",
        );
        assert_eq!(fehlt.ursache, AbgleichUrsache::OrdnerFehlt);
        assert_eq!(
            fehlt.grund,
            "Ein eingerichteter Ordner wurde nicht gefunden."
        );
        assert!(fehlt.schritt_danach.contains("Einstellungen › Dateien"));

        assert_eq!(
            fehler_einordnen(
                "einlesen",
                "Studium: No such file or directory (os error 2)"
            )
            .ursache,
            AbgleichUrsache::OrdnerFehlt
        );
        assert_eq!(
            fehler_einordnen("drive", "The system cannot find the path specified.").ursache,
            AbgleichUrsache::OrdnerFehlt
        );

        // Timeout wins over `dial tcp` so a hanging connection is not reported as offline.
        let zeit = fehler_einordnen("drive", "dial tcp 142.250.185.10:443: i/o timeout");
        assert_eq!(zeit.ursache, AbgleichUrsache::Zeitueberschreitung);
        assert_eq!(zeit.grund, "Der Abgleich hat zu lange gedauert.");

        assert_eq!(
            fehler_einordnen("drive", "context deadline exceeded").ursache,
            AbgleichUrsache::Zeitueberschreitung
        );
        assert_eq!(
            fehler_einordnen(
                "gedaechtnis",
                "fatal: unable to access '...': Operation too slow. Less than 1000 bytes/sec"
            )
            .ursache,
            AbgleichUrsache::Zeitueberschreitung
        );

        // Unknown errors stay unknown (and keep raw stderr for Details), never misclassified.
        for (schritt, roh, grund) in [
            (
                "drive",
                "Failed to start rclone-gdrive-bisync.service: Unit rclone-gdrive-bisync.service not found.",
                "Google Drive konnte nicht abgeglichen werden.",
            ),
            (
                "drive",
                "systemctl: error while loading shared libraries: libcrypto.so.3: cannot open shared object file: No such file or directory",
                "Google Drive konnte nicht abgeglichen werden.",
            ),
            (
                "drive",
                "Job for rclone-gdrive-bisync.service failed because the control process exited with error code.",
                "Google Drive konnte nicht abgeglichen werden.",
            ),
            (
                "drive",
                "ERROR : Bisync critical error: Must run --resync to recover.",
                "Google Drive konnte nicht abgeglichen werden.",
            ),
            (
                "gedaechtnis",
                "fatal: unable to access 'https://github.com/example/repo.git/': SSL certificate problem: unable to get local issuer certificate",
                "Das Gedächtnis konnte nicht abgeglichen werden.",
            ),
            (
                "drive",
                "ERROR : T3/Blatt_401.pdf: corrupted on transfer",
                "Google Drive konnte nicht abgeglichen werden.",
            ),
            (
                "drive",
                "ERROR : Anmeldung.pdf: checksum mismatch",
                "Google Drive konnte nicht abgeglichen werden.",
            ),
            (
                "drive",
                "ERROR : Offline_Notizen.md: permission denied",
                "Google Drive konnte nicht abgeglichen werden.",
            ),
            (
                "gedaechtnis",
                "fatal: remote origin does not exist",
                "Das Gedächtnis konnte nicht abgeglichen werden.",
            ),
        ] {
            let u = fehler_einordnen(schritt, roh);
            assert_eq!(u.ursache, AbgleichUrsache::Unbekannt, "{roh}");
            assert_eq!(u.grund, grund);
            assert_eq!(u.text, roh);
        }
    }

    #[test]
    fn a_sync_reports_each_step_and_the_files_it_reads() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        for i in 0..3 {
            datei(drive.path(), &format!("T3/Blatt {i}.pdf"), "pdf");
        }
        einrichten(&v, drive.path()).unwrap();
        drive_befehl_setzen(&v, &[]).unwrap();
        let mut stand = Vec::new();
        abgleichen_mit(&v, None, &mut |s, f, g| stand.push((s.to_string(), f, g)));
        let stand: Vec<_> = stand.iter().map(|(s, f, g)| (s.as_str(), *f, *g)).collect();
        assert_eq!(
            stand,
            [
                ("drive", 0, 0),
                ("einlesen", 0, 3),
                ("einlesen", 1, 3),
                ("einlesen", 2, 3),
                ("einlesen", 3, 3),
            ]
        );
    }

    #[test]
    fn the_explorer_opens_plain_markdown_and_creates_notes_and_folders() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/alt.md", "# Spin\n$x$ und [[Verweis]]\n");
        datei(drive.path(), "T3/Blatt.pdf", "pdf");
        std::fs::create_dir_all(drive.path().join("leer/tief")).unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        assert_eq!(ordner_liste(&v, id).unwrap(), ["T3", "leer", "leer/tief"]);

        let liste = nach_pfad(&v, id);
        let md = liste["T3/alt.md"].kennung;
        assert_eq!(
            text_lesen(&v, id, md).unwrap(),
            "# Spin\n$x$ und [[Verweis]]\n"
        );
        text_schreiben(&v, id, md, "# Spin\n$x$ und [[Verweis]]\n", "neu").unwrap();
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/alt.md")).unwrap(),
            "neu",
            "no header is written into the file"
        );
        datei(drive.path(), "T3/alt.md", "vom Laptop");
        assert!(
            text_schreiben(&v, id, md, "neu", "neu!").is_err(),
            "a change from outside is never overwritten"
        );
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/alt.md")).unwrap(),
            "vom Laptop"
        );
        let pdf = liste["T3/Blatt.pdf"].kennung;
        assert!(text_lesen(&v, id, pdf).is_err());
        assert!(text_schreiben(&v, id, pdf, "pdf", "x").is_err());
        assert_eq!(lies(&v, id, pdf).unwrap(), b"pdf");

        // `.whiteboard` pointer files are readable via `text_lesen` for Explorer preview & double-click (#1691),
        // while `text_schreiben` remains restricted to Markdown notes.
        datei(
            drive.path(),
            "T3/Whiteboards/Gauß und Coulomb.whiteboard",
            "{\"brett\":\"B1\",\"schema\":1}\n",
        );
        einlesen(&v, id).unwrap();
        let wb = nach_pfad(&v, id)["T3/Whiteboards/Gauß und Coulomb.whiteboard"].kennung;
        assert_eq!(
            text_lesen(&v, id, wb).unwrap(),
            "{\"brett\":\"B1\",\"schema\":1}\n"
        );
        assert!(text_schreiben(&v, id, wb, "{\"brett\":\"B1\",\"schema\":1}\n", "{}").is_err());

        let neu = notiz_anlegen(&v, id, "leer/tief/Idee.md").unwrap();
        assert_eq!(nach_pfad(&v, id)["leer/tief/Idee.md"].kennung, neu);
        assert_eq!(text_lesen(&v, id, neu).unwrap(), "");
        assert!(
            notiz_anlegen(&v, id, "leer/tief/Idee.md").is_err(),
            "never overwrites"
        );
        assert!(notiz_anlegen(&v, id, "fehlt/x.md").is_err());
        assert!(notiz_anlegen(&v, id, "T3/x.pdf").is_err());
        assert!(notiz_anlegen(&v, id, "../x.md").is_err());

        ordner_anlegen(&v, id, "T3/Neu").unwrap();
        assert!(drive.path().join("T3/Neu").is_dir());
        assert!(ordner_anlegen(&v, id, "T3/Neu").is_err());

        geoeffnet(&v, id, md).unwrap();
        let arten: Vec<String> = ereignisse(&v)
            .unwrap()
            .events
            .iter()
            .filter_map(|e| text(e, "art").map(str::to_string))
            .collect();
        assert!(arten.contains(&"datei_geoeffnet".to_string()));
    }

    #[test]
    fn text_schreiben_saves_latex_files_with_conflict_check_and_rejects_other_types() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let alt = "\\documentclass{article}\n\\begin{document}Alt\\end{document}\n";
        let neu = "\\documentclass{article}\n\\begin{document}Neu\\end{document}\n";
        datei(drive.path(), "00_Inbox/test-latex/broken.tex", alt);
        datei(drive.path(), "00_Inbox/test-latex/UPPER.TEX", "% old\n");
        datei(drive.path(), "00_Inbox/test-latex/doc.pdf", "%PDF-1.4");
        datei(drive.path(), "00_Inbox/test-latex/notes.txt", "plain");
        datei(drive.path(), "00_Inbox/test-latex/meta.json", "{}");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();

        let liste = nach_pfad(&v, id);
        let tex = liste["00_Inbox/test-latex/broken.tex"].kennung;
        let tex_upper = liste["00_Inbox/test-latex/UPPER.TEX"].kennung;
        let pdf = liste["00_Inbox/test-latex/doc.pdf"].kennung;
        let txt = liste["00_Inbox/test-latex/notes.txt"].kennung;
        let json = liste["00_Inbox/test-latex/meta.json"].kennung;

        assert_eq!(text_lesen(&v, id, tex).unwrap(), alt);
        text_schreiben(&v, id, tex, alt, neu).unwrap();
        assert_eq!(
            std::fs::read_to_string(drive.path().join("00_Inbox/test-latex/broken.tex")).unwrap(),
            neu
        );
        assert_eq!(text_lesen(&v, id, tex).unwrap(), neu);

        // Stale `vorher` must be refused without touching the file on disk.
        assert!(text_schreiben(&v, id, tex, alt, "% overwrite").is_err());
        assert_eq!(
            std::fs::read_to_string(drive.path().join("00_Inbox/test-latex/broken.tex")).unwrap(),
            neu
        );

        // Case-insensitive `.TEX` extension works too.
        text_schreiben(&v, id, tex_upper, "% old\n", "% new\n").unwrap();
        assert_eq!(
            std::fs::read_to_string(drive.path().join("00_Inbox/test-latex/UPPER.TEX")).unwrap(),
            "% new\n"
        );

        // Non-Markdown / non-LaTeX files remain rejected.
        for (datei_id, vorher) in [(pdf, "%PDF-1.4"), (txt, "plain"), (json, "{}")] {
            let err = text_schreiben(&v, id, datei_id, vorher, "x").unwrap_err();
            assert!(
                err.to_string().contains("Markdown- oder LaTeX-Datei"),
                "unexpected error: {err}"
            );
        }
    }

    #[test]
    fn a_link_leads_to_the_file_of_that_name_nearest_first_and_back() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        for (pfad, text) in [
            (
                "M/Feder.md",
                "[[Harmonischer Oszillator]] und [[andere/ziel.md#Teil|Ziel]] [[Weg]]\n",
            ),
            ("M/Harmonischer Oszillator.md", "kein Link, [[offen\n]]"),
            ("Q/Harmonischer Oszillator.md", ""),
            ("andere/Ziel.md", ""),
            ("C/Mehr.md", "[[Q/Harmonischer Oszillator]]"),
            ("C/Code.md", "```\n[[Ziel]]\n```\nund `[[Ziel]]`\n"),
            ("M/Weg.md", ""),
            ("Z/Weg.md", ""),
        ] {
            datei(drive.path(), pfad, text);
        }
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        // Gone from disk, the memory keeps it as "kommt noch".
        std::fs::remove_file(drive.path().join("M/Weg.md")).unwrap();
        einlesen(&v, id).unwrap();
        let alle = nach_pfad(&v, id);
        assert!(!alle["M/Weg.md"].da);
        let k = |pfad: &str| alle[pfad].kennung;
        let ziel = |von: &str, z: &str| verweis_ziel(&v, id, k(von), z).unwrap();
        let feder = "M/Feder.md";

        assert_eq!(
            ziel(feder, "Harmonischer Oszillator"),
            Some(k("M/Harmonischer Oszillator.md"))
        );
        assert_eq!(
            ziel("Q/Harmonischer Oszillator.md", "harmonischer oszillator"),
            Some(k("Q/Harmonischer Oszillator.md"))
        );
        assert_eq!(
            ziel(feder, "andere/ziel.md#Teil"),
            Some(k("andere/Ziel.md"))
        );
        assert_eq!(
            ziel(feder, "q/Harmonischer Oszillator.md"),
            Some(k("Q/Harmonischer Oszillator.md")),
            "a folder in the link picks among files of the same name"
        );
        assert_eq!(ziel(feder, "X/Harmonischer Oszillator"), None);
        assert_eq!(ziel(feder, "Gibt es nicht"), None);
        assert_eq!(
            ziel(feder, "Weg"),
            Some(k("Z/Weg.md")),
            "one on disk before a nearer grey one"
        );

        let zurueck = |pfad: &str| -> Vec<String> {
            rueckverweise(&v, id, k(pfad))
                .unwrap()
                .into_iter()
                .map(|d| d.pfad)
                .collect()
        };
        assert_eq!(zurueck("M/Harmonischer Oszillator.md"), [feder]);
        assert_eq!(
            zurueck("andere/Ziel.md"),
            [feder],
            "links in code do not count"
        );
        assert_eq!(zurueck("Z/Weg.md"), [feder]);
        assert_eq!(
            zurueck("Q/Harmonischer Oszillator.md"),
            ["C/Mehr.md"],
            "the plain link leads to the nearer file, the one with a folder here"
        );
        assert!(
            zurueck(feder).is_empty(),
            "a link over a line break is none"
        );
    }

    #[test]
    fn short_id_link_resolves_to_id_slug_note_and_backlink() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let ziel_id = Id::new();
        let ziel_pfad = format!("Mechanik/{ziel_id}-bloch-theorem.md");
        datei(drive.path(), &ziel_pfad, "# Bloch-Theorem\n");
        datei(
            drive.path(),
            "Mechanik/Notiz.md",
            &format!("Siehe [[{ziel_id}|Bloch]].\n"),
        );
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let alle = nach_pfad(&v, id);
        let ziel_k = alle[&ziel_pfad].kennung;
        let notiz_k = alle["Mechanik/Notiz.md"].kennung;

        assert_eq!(
            verweis_ziel(&v, id, notiz_k, &format!("{ziel_id}|Bloch")).unwrap(),
            Some(ziel_k)
        );
        let back: Vec<String> = rueckverweise(&v, id, ziel_k)
            .unwrap()
            .into_iter()
            .map(|d| d.pfad)
            .collect();
        assert_eq!(back, ["Mechanik/Notiz.md"]);
    }

    #[test]
    fn paths_from_the_log_never_leave_the_folder() {
        let (_g, v) = geraet("pc");
        let aussen = tempfile::tempdir().unwrap();
        datei(aussen.path(), "geheim.pdf", "geheim");
        datei(aussen.path(), "drive/a.pdf", "a");
        let drive = aussen.path().join("drive");
        let id = einrichten(&v, &drive).unwrap().id;
        einlesen(&v, id).unwrap();
        let a = nach_pfad(&v, id)["a.pdf"].kennung;
        // As a hand-edited or foreign log line could bring them in through the sync.
        let (absolut, hoch) = (Id::new(), Id::new());
        let geheim = aussen.path().join("geheim.pdf");
        anhaengen(
            &v,
            vec![
                ereignis(json!({"art": "datei_neu", "vault": id.to_string(),
                    "datei": absolut.to_string(), "pfad": geheim.to_str().unwrap()})),
                ereignis(json!({"art": "datei_neu", "vault": id.to_string(),
                    "datei": hoch.to_string(), "pfad": "../geheim.pdf"})),
                ereignis(json!({"art": "datei_verschoben", "vault": id.to_string(),
                    "datei": a.to_string(), "von": "a.pdf", "nach": "../geheim.pdf"})),
            ],
        )
        .unwrap();
        for d in [absolut, hoch] {
            assert!(lies(&v, id, d).is_err(), "unknown, not read");
        }
        assert_eq!(lies(&v, id, a).unwrap(), b"a", "the move is ignored");
    }

    #[test]
    fn old_kinds_are_read_as_todays_and_app_kinds_only_at_their_place() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        for p in [
            "T3/a.pdf",
            "T3/b.pdf",
            "T3/c.pdf",
            "T3/d.pdf",
            "T3/Lektionen/w.md",
        ] {
            datei(drive.path(), p, p);
        }
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        einlesen(&v, id).unwrap();
        let k = |p: &str| nach_pfad(&v, id)[p].kennung;
        // As the log of 0.5 before 14 Nov wrote them.
        let alt = [
            ("T3/a.pdf", "uebungsblatt"),
            ("T3/b.pdf", "loesung"),
            ("T3/c.pdf", "altpruefung"),
            ("T3/d.pdf", "handschrift"),
        ];
        let events = alt
            .iter()
            .map(|(p, art)| ereignis(eingeordnet(id, k(p), art, Some("T3"), None)))
            .collect();
        anhaengen(&v, events).unwrap();
        let arten: Vec<_> = alt
            .iter()
            .map(|(p, _)| nach_pfad(&v, id)[*p].art.clone().unwrap())
            .collect();
        assert_eq!(
            arten,
            ["uebungsblatt", "altpruefung", "altpruefung", "notiz"]
        );
        einordnen(&v, id, k("T3/a.pdf"), "uebungsblatt", None).unwrap();
        assert!(
            einordnen(&v, id, k("T3/b.pdf"), "loesung", None).is_err(),
            "no longer chosen"
        );

        assert!(
            einordnen(&v, id, k("T3/a.pdf"), "lektion", Some("T3")).is_err(),
            "not chosen by hand"
        );
        einordnen(&v, id, k("T3/Lektionen/w.md"), "lektion", Some("T3")).unwrap();
    }

    #[test]
    fn a_file_from_outside_is_copied_in_and_read_in() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let aussen = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/da.pdf", "da");
        datei(aussen.path(), "Blatt 6.pdf", "neu");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let quelle = aussen.path().join("Blatt 6.pdf");

        let k = hineinlegen(&v, id, &quelle, "T3").unwrap();
        assert_eq!(nach_pfad(&v, id)["T3/Blatt 6.pdf"].kennung, k);
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/Blatt 6.pdf")).unwrap(),
            "neu"
        );
        assert!(quelle.is_file(), "the original stays");
        assert!(vorschlaege(&v, id).unwrap().iter().any(|p| p.kennung == k));

        datei(aussen.path(), "Blatt 6.pdf", "anders");
        assert!(
            hineinlegen(&v, id, &quelle, "T3").is_err(),
            "never overwrites"
        );
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/Blatt 6.pdf")).unwrap(),
            "neu"
        );
        assert!(hineinlegen(&v, id, &quelle, "fehlt").is_err());
        assert!(hineinlegen(&v, id, &quelle, "../x").is_err());
        assert!(
            hineinlegen(&v, id, aussen.path(), "T3").is_err(),
            "a folder"
        );
        hineinlegen(&v, id, &quelle, "").unwrap();
        assert!(drive.path().join("Blatt 6.pdf").is_file());
    }

    #[test]
    fn a_link_typed_into_a_new_note_opens_any_file_also_without_extension() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "Handschrift/test.pdf", "pdf");
        datei(drive.path(), "T3/Blatt 5.pdf", "pdf");
        datei(drive.path(), "T3/Blatt 5.md", "notiz");
        datei(drive.path(), "E/Protokoll.tex", "tex");
        datei(drive.path(), "M/Federpendel.md", "");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let neu = notiz_anlegen(&v, id, "M/Neue Notiz.md").unwrap();
        let k = |p: &str| nach_pfad(&v, id)[p].kennung;
        let ziel = |z: &str| verweis_ziel(&v, id, neu, z).unwrap();

        assert_eq!(ziel("Federpendel"), Some(k("M/Federpendel.md")));
        assert_eq!(ziel("test"), Some(k("Handschrift/test.pdf")));
        assert_eq!(ziel("Test.pdf"), Some(k("Handschrift/test.pdf")));
        assert_eq!(ziel("Protokoll"), Some(k("E/Protokoll.tex")));
        assert_eq!(
            ziel("Blatt 5"),
            Some(k("T3/Blatt 5.md")),
            "without extension the note comes first"
        );
        assert_eq!(ziel("Blatt 5.pdf"), Some(k("T3/Blatt 5.pdf")));
        assert_eq!(ziel("T3/Blatt 5.pdf"), Some(k("T3/Blatt 5.pdf")));
        assert_eq!(ziel("t3/blatt 5"), Some(k("T3/Blatt 5.md")));
        assert_eq!(ziel("X/test"), None);

        datei(drive.path(), "M/Neue Notiz.md", "[[test]]");
        assert_eq!(
            rueckverweise(&v, id, k("Handschrift/test.pdf"))
                .unwrap()
                .into_iter()
                .map(|d| d.pfad)
                .collect::<Vec<_>>(),
            ["M/Neue Notiz.md"]
        );
    }

    #[test]
    fn pdf_schreiben_writes_to_the_selected_vault_even_when_names_collide_or_tutor_cannot_read() {
        let (_g, v) = geraet("pc");
        let a_dir = tempfile::tempdir().unwrap();
        let b_dir = tempfile::tempdir().unwrap();
        datei(a_dir.path(), "Uebung.pdf", "%PDF-1.4\nA\n");
        datei(b_dir.path(), "Uebung.pdf", "%PDF-1.4\nB\n");
        datei(b_dir.path(), "Privat/Geheim.pdf", "%PDF-1.4\ngeheim\n");
        let a = einrichten(&v, a_dir.path()).unwrap().id;
        let b = einrichten(&v, b_dir.path()).unwrap().id;
        schalter_setzen(&v, b, "Privat", Schalter::Lesen, false).unwrap();
        einlesen(&v, a).unwrap();
        einlesen(&v, b).unwrap();

        let b_map = nach_pfad(&v, b);
        let b_uebung = b_map["Uebung.pdf"].kennung;
        let b_geheim = b_map["Privat/Geheim.pdf"].kennung;

        let stand = |s: &[u8]| crate::pdf_anmerkungen::stand(s);
        pdf_schreiben(
            &v,
            b,
            b_uebung,
            b"%PDF-1.4\nB-markiert\n",
            &stand(b"%PDF-1.4\nB\n"),
        )
        .unwrap();
        // Bytes made from the version before are refused, the file keeps what is in it.
        assert!(pdf_schreiben(
            &v,
            b,
            b_uebung,
            b"%PDF-1.4\nalt\n",
            &stand(b"%PDF-1.4\nB\n")
        )
        .is_err());
        assert_eq!(
            std::fs::read(a_dir.path().join("Uebung.pdf")).unwrap(),
            b"%PDF-1.4\nA\n"
        );
        assert!(!a_dir.path().join("Uebung.original.pdf").exists());
        assert_eq!(
            std::fs::read(b_dir.path().join("Uebung.pdf")).unwrap(),
            b"%PDF-1.4\nB-markiert\n"
        );
        assert_eq!(
            std::fs::read(b_dir.path().join("Uebung.original.pdf")).unwrap(),
            b"%PDF-1.4\nB\n"
        );

        pdf_schreiben(
            &v,
            b,
            b_geheim,
            b"%PDF-1.4\ngeheim-markiert\n",
            &stand(b"%PDF-1.4\ngeheim\n"),
        )
        .unwrap();
        assert_eq!(
            std::fs::read(b_dir.path().join("Privat/Geheim.pdf")).unwrap(),
            b"%PDF-1.4\ngeheim-markiert\n"
        );
        assert_eq!(
            std::fs::read(b_dir.path().join("Privat/Geheim.original.pdf")).unwrap(),
            b"%PDF-1.4\ngeheim\n"
        );
    }

    #[test]
    fn pdf_notizen_reads_and_writes_sticky_notes_in_a_datei_vault_pdf() {
        use lopdf::dictionary;

        let mut doc = lopdf::Document::with_version("1.5");
        let pages = doc.new_object_id();
        let eins = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
        });
        doc.objects.insert(
            pages,
            dictionary! {
                "Type" => "Pages", "Kids" => vec![eins.into()], "Count" => 1,
            }
            .into(),
        );
        let katalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
        doc.trailer.set("Root", katalog);
        let mut pdf_bytes = Vec::new();
        doc.save_to(&mut pdf_bytes).unwrap();

        let (_g, v) = geraet("pc");
        let d_dir = tempfile::tempdir().unwrap();
        std::fs::write(d_dir.path().join("Skript.pdf"), &pdf_bytes).unwrap();
        std::fs::write(d_dir.path().join("Notiz.md"), "Hallo").unwrap();
        let dv = einrichten(&v, d_dir.path()).unwrap().id;
        einlesen(&v, dv).unwrap();
        let liste = dateien(&v, dv).unwrap();
        let pdf_id = liste
            .iter()
            .find(|d| d.pfad == "Skript.pdf")
            .unwrap()
            .kennung;
        let md_id = liste.iter().find(|d| d.pfad == "Notiz.md").unwrap().kennung;

        assert!(pdf_notizen(&v, dv, pdf_id).unwrap().is_empty());
        let (notiz, frage) =
            pdf_notiz_setzen(&v, dv, pdf_id, 1, (0.3, 0.4), "@Tutor woher kommt das?").unwrap();
        assert_eq!(notiz.seite, 1);
        assert_eq!(notiz.text, "@Tutor woher kommt das?");
        assert!(frage.as_deref().unwrap_or("").contains("Skript.pdf"));

        let danach = pdf_notizen(&v, dv, pdf_id).unwrap();
        assert_eq!(danach.len(), 1);
        assert_eq!(danach[0].notiz, notiz.notiz);
        assert!(d_dir.path().join("Skript.original.pdf").exists());
        assert!(pdf_notiz_setzen(&v, dv, md_id, 1, (0.5, 0.5), "x").is_err());

        let (bearbeitet, frage2) =
            pdf_notiz_bearbeiten(&v, dv, pdf_id, &notiz.notiz, "Geändert").unwrap();
        assert_eq!(bearbeitet.text, "Geändert");
        assert_eq!(frage2, None);
        assert_eq!(pdf_notizen(&v, dv, pdf_id).unwrap()[0].text, "Geändert");

        pdf_notiz_loeschen(&v, dv, pdf_id, &notiz.notiz).unwrap();
        assert!(pdf_notizen(&v, dv, pdf_id).unwrap().is_empty());
    }

    #[test]
    fn without_device_name_filesystem_stays_untouched() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "a/x.pdf", "x");
        std::fs::create_dir_all(drive.path().join("b")).unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let k = nach_pfad(&v, id)["a/x.pdf"].kennung;

        // Remove device name to simulate missing setup.
        std::fs::remove_file(v.path(LOCAL_DIR).join("geraet")).unwrap();

        assert!(matches!(
            verschieben(&v, id, k, "b/x.pdf"),
            Err(Error::NoDevice)
        ));
        assert!(drive.path().join("a/x.pdf").is_file());
        assert!(!drive.path().join("b/x.pdf").exists());

        assert!(matches!(
            notiz_anlegen(&v, id, "b/neu.md"),
            Err(Error::NoDevice)
        ));
        assert!(!drive.path().join("b/neu.md").exists());
    }

    #[test]
    fn tutor_darf_blocks_non_canonical_paths_and_strips_verbatim_prefix() {
        assert_eq!(
            ohne_verbatim(Path::new(r"\\?\C:\Users\a\privat\x.pdf")),
            PathBuf::from(r"C:\Users\a\privat\x.pdf")
        );
        assert_eq!(
            ohne_verbatim(Path::new(r"\\?\UNC\server\share\x.pdf")),
            PathBuf::from(r"\\server\share\x.pdf")
        );
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "privat/geheim.pdf", "x");
        datei(drive.path(), "offen/ok.pdf", "y");
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "privat", Schalter::Lesen, false).unwrap();
        let darf = tutor_darf(&v).unwrap();
        assert!(darf(&drive.path().join("offen/ok.pdf")));
        assert!(!darf(&drive.path().join("privat/geheim.pdf")));
        // Non-canonical `..` path and non-existent path inside locked folder must also be denied.
        assert!(!darf(&drive.path().join("offen/../privat/geheim.pdf")));
        assert!(!darf(&drive.path().join("offen/../privat/neu.pdf")));
    }

    #[test]
    fn windows_case_insensitive_root_and_drive_root_never_fail_open() {
        assert_eq!(
            unter_wurzel_ci(r"c:\uni\Privat\geheim.pdf", r"C:\Uni").as_deref(),
            Some("Privat/geheim.pdf")
        );
        assert_eq!(
            unter_wurzel_ci(r"C:\Uni\privat\neu.pdf", r"C:\Uni").as_deref(),
            Some("privat/neu.pdf")
        );
        // Drive root `C:\` must match without requiring a doubled backslash.
        assert_eq!(
            unter_wurzel_ci(r"c:\Privat\geheim.pdf", r"C:\").as_deref(),
            Some("Privat/geheim.pdf")
        );
        // Sibling folder `C:\Uni2` must not match `C:\Uni`.
        assert_eq!(unter_wurzel_ci(r"C:\Uni2\a.pdf", r"C:\Uni"), None);

        // Mixed-case folder switch lookup (`Privat` locked, queried as `privat` or `PRIVAT/Sub`).
        let mut s = Stand::default();
        s.schalter
            .insert(("Privat".to_string(), Schalter::Lesen), (0, false));
        assert!(!s.gilt_mit("Privat", Schalter::Lesen, true));
        assert!(!s.gilt_mit("privat", Schalter::Lesen, true));
        assert!(!s.gilt_mit("PRIVAT/Unter", Schalter::Lesen, true));
        assert!(s.gilt_mit("Offen", Schalter::Lesen, true));
    }

    #[test]
    fn ci_schalter_last_event_wins_across_case_variants() {
        let vid = Id::new();
        let schalter_ev = |ordner: &str, schalter: Schalter, an: bool| {
            ereignis(json!({
                "art": "ordner_schalter",
                "vault": vid.to_string(),
                "ordner": ordner,
                "schalter": schalter.name(),
                "an": an,
            }))
        };

        // First `"privat"` readable, later `"Privat"` locked: under `ci = true` the later lock
        // must win for every casing and subfolder; under `ci = false` both stay distinct.
        let s_gesperrt = stand(
            &[
                schalter_ev("privat", Schalter::Lesen, true),
                schalter_ev("Privat", Schalter::Lesen, false),
            ],
            vid,
        );
        assert!(!s_gesperrt.gilt_mit("Privat", Schalter::Lesen, true));
        assert!(!s_gesperrt.gilt_mit("privat", Schalter::Lesen, true));
        assert!(!s_gesperrt.gilt_mit("PRIVAT/Unter", Schalter::Lesen, true));
        assert!(s_gesperrt.gilt_mit("privat", Schalter::Lesen, false));
        assert!(!s_gesperrt.gilt_mit("Privat", Schalter::Lesen, false));
        assert!(s_gesperrt.gilt_mit("PRIVAT", Schalter::Lesen, false));

        // Reverse order: first `"Privat"` locked, later `"privat"` readable.
        let s_offen = stand(
            &[
                schalter_ev("Privat", Schalter::Lesen, false),
                schalter_ev("privat", Schalter::Lesen, true),
            ],
            vid,
        );
        assert!(s_offen.gilt_mit("Privat", Schalter::Lesen, true));
        assert!(s_offen.gilt_mit("privat", Schalter::Lesen, true));
        assert!(s_offen.gilt_mit("PRIVAT/Unter", Schalter::Lesen, true));
        assert!(!s_offen.gilt_mit("Privat", Schalter::Lesen, false));
        assert!(s_offen.gilt_mit("privat", Schalter::Lesen, false));

        // Cortex listing under `ci = true` also follows last-event-wins and avoids duplicates.
        let s_cortex_aus = stand(
            &[
                schalter_ev("T3", Schalter::Cortex, true),
                schalter_ev("t3", Schalter::Cortex, false),
            ],
            vid,
        );
        assert!(s_cortex_aus.cortexe_mit(true).is_empty());
        assert_eq!(s_cortex_aus.cortexe_mit(false), vec!["T3"]);

        let s_cortex_an = stand(
            &[
                schalter_ev("T3", Schalter::Cortex, true),
                schalter_ev("t3", Schalter::Cortex, true),
            ],
            vid,
        );
        assert_eq!(s_cortex_an.cortexe_mit(true), vec!["t3"]);
        assert_eq!(s_cortex_an.cortexe_mit(false), vec!["T3", "t3"]);
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_in_datei_vault_are_never_read_or_written() {
        let (_g, v) = geraet("pc");
        let aussen = tempfile::tempdir().unwrap();
        datei(aussen.path(), "geheim.md", "geheim");
        datei(aussen.path(), "geheim.pdf", "%PDF-1.4\ngeheim\n");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/notiz.md", "ok");
        datei(drive.path(), "T3/skript.pdf", "%PDF-1.4\nok\n");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let k_md = nach_pfad(&v, id)["T3/notiz.md"].kennung;
        let k_pdf = nach_pfad(&v, id)["T3/skript.pdf"].kennung;

        // Replace tracked files with symlinks pointing outside the Datei-Vault.
        let ziel_md = drive.path().join("T3/notiz.md");
        std::fs::remove_file(&ziel_md).unwrap();
        std::os::unix::fs::symlink(aussen.path().join("geheim.md"), &ziel_md).unwrap();

        let ziel_pdf = drive.path().join("T3/skript.pdf");
        std::fs::remove_file(&ziel_pdf).unwrap();
        std::os::unix::fs::symlink(aussen.path().join("geheim.pdf"), &ziel_pdf).unwrap();

        assert!(lies(&v, id, k_md).is_err());
        assert!(text_lesen(&v, id, k_md).is_err());
        assert!(text_schreiben(&v, id, k_md, "geheim", "neu").is_err());
        assert!(tutor::lesen(&v, k_md).is_err());

        assert!(lies(&v, id, k_pdf).is_err());
        assert!(pdf_schreiben(
            &v,
            id,
            k_pdf,
            b"%PDF-1.4\nneu\n",
            &crate::pdf_anmerkungen::stand(b"%PDF-1.4\ngeheim\n"),
        )
        .is_err());
        assert!(tutor::lesen(&v, k_pdf).is_err());

        assert_eq!(
            std::fs::read_to_string(aussen.path().join("geheim.md")).unwrap(),
            "geheim"
        );
        assert_eq!(
            std::fs::read(aussen.path().join("geheim.pdf")).unwrap(),
            b"%PDF-1.4\ngeheim\n"
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_subfolder_outside_datei_vault_is_rejected() {
        let (_g, v) = geraet("pc");
        let aussen = tempfile::tempdir().unwrap();
        datei(aussen.path(), "notiz.md", "geheim");
        datei(aussen.path(), "skript.pdf", "%PDF-1.4\ngeheim\n");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/notiz.md", "ok");
        datei(drive.path(), "T3/skript.pdf", "%PDF-1.4\nok\n");
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        let k_md = nach_pfad(&v, id)["T3/notiz.md"].kennung;
        let k_pdf = nach_pfad(&v, id)["T3/skript.pdf"].kennung;

        // Replace the whole subfolder with a symlink to a directory outside the Datei-Vault.
        let ordner = drive.path().join("T3");
        std::fs::remove_dir_all(&ordner).unwrap();
        std::os::unix::fs::symlink(aussen.path(), &ordner).unwrap();

        assert!(lies(&v, id, k_md).is_err());
        assert!(text_lesen(&v, id, k_md).is_err());
        assert!(text_schreiben(&v, id, k_md, "geheim", "neu").is_err());
        assert!(tutor::lesen(&v, k_md).is_err());

        assert!(lies(&v, id, k_pdf).is_err());
        assert!(pdf_schreiben(
            &v,
            id,
            k_pdf,
            b"%PDF-1.4\nneu\n",
            &crate::pdf_anmerkungen::stand(b"%PDF-1.4\ngeheim\n"),
        )
        .is_err());
        assert!(tutor::lesen(&v, k_pdf).is_err());

        assert_eq!(
            std::fs::read_to_string(aussen.path().join("notiz.md")).unwrap(),
            "geheim"
        );
        assert_eq!(
            std::fs::read(aussen.path().join("skript.pdf")).unwrap(),
            b"%PDF-1.4\ngeheim\n"
        );
    }

    #[test]
    fn google_document_detection_and_pdf_path_mapping() {
        assert!(ist_google_dokument("T3/Protokoll.gdoc"));
        assert!(ist_google_dokument("Tabelle.GSHEET"));
        assert!(ist_google_dokument("Vortrag.gslides"));
        assert!(!ist_google_dokument("T3/Blatt 5.pdf"));
        assert!(!ist_google_dokument("Notiz.md"));
        assert!(!ist_google_dokument("ohne_endung"));

        assert_eq!(
            google_dokument_pdf_pfad("T3/Protokoll.gdoc").as_deref(),
            Some("T3/Protokoll.pdf")
        );
        assert_eq!(
            google_dokument_pdf_pfad("Tabelle.GSHEET").as_deref(),
            Some("Tabelle.pdf")
        );
        assert_eq!(
            google_dokument_pdf_pfad("a/b/Vortrag.gslides").as_deref(),
            Some("a/b/Vortrag.pdf")
        );
        assert_eq!(google_dokument_pdf_pfad("T3/Blatt 5.pdf"), None);
    }

    #[test]
    fn extracts_rclone_remote_from_command_and_systemd_unit() {
        let v = |xs: &[&str]| xs.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();

        assert_eq!(
            rclone_ziel_aus_befehl(&v(&[
                "rclone",
                "bisync",
                "gdrive:Uni",
                "/uni",
                "--drive-skip-gdocs"
            ])),
            Some(RcloneZiel {
                programm: "rclone".into(),
                remote: "gdrive:Uni".into(),
                lokal: Some("/uni".into()),
            })
        );
        // Reversed positional order (local first, remote second)
        assert_eq!(
            rclone_ziel_aus_befehl(&v(&["rclone", "bisync", "/uni", "gdrive:Uni"])),
            Some(RcloneZiel {
                programm: "rclone".into(),
                remote: "gdrive:Uni".into(),
                lokal: Some("/uni".into()),
            })
        );
        // Windows drive letter must not be mistaken for an rclone remote.
        assert_eq!(
            rclone_ziel_aus_befehl(&v(&["rclone.exe", "sync", "gdrive:", "C:\\Uni"])),
            Some(RcloneZiel {
                programm: "rclone.exe".into(),
                remote: "gdrive:".into(),
                lokal: Some("C:\\Uni".into()),
            })
        );
        // Flag values like --backup-dir must be skipped.
        assert_eq!(
            rclone_ziel_aus_befehl(&v(&[
                "rclone",
                "copy",
                "--backup-dir",
                "gdrive:bak",
                "gdrive:Uni",
                "/uni",
            ])),
            Some(RcloneZiel {
                programm: "rclone".into(),
                remote: "gdrive:Uni".into(),
                lokal: Some("/uni".into()),
            })
        );
        assert_eq!(rclone_ziel_aus_befehl(&v(&[])), None);
        assert_eq!(rclone_ziel_aus_befehl(&v(&["git", "pull"])), None);
        assert_eq!(
            rclone_ziel_aus_befehl(&v(&["rclone", "sync", ":sftp,host=evil:/", "/uni"])),
            None
        );
        assert_eq!(
            rclone_ziel_aus_befehl(&v(&["rclone", "sync", "gdrive,ssh=id:Uni", "/uni"])),
            None
        );

        let unit = "\
[Service]
Type=oneshot
ExecStart=/usr/bin/rclone bisync \\
  \"gdrive:Mein Uni\" /home/user/Uni \\
  --drive-skip-gdocs
";
        assert_eq!(
            rclone_ziel_aus_systemd_unit(unit),
            Some(RcloneZiel {
                programm: "/usr/bin/rclone".into(),
                remote: "gdrive:Mein Uni".into(),
                lokal: Some("/home/user/Uni".into()),
            })
        );
    }

    #[test]
    fn builds_rclone_copy_command_for_normal_files_and_google_docs() {
        let tmp = tempfile::tempdir().unwrap();
        let wurzel = tmp.path().join("Uni");
        std::fs::create_dir_all(wurzel.join("T3")).unwrap();

        let ziel = RcloneZiel {
            programm: "rclone".into(),
            remote: "gdrive:Uni".into(),
            lokal: Some(wurzel.to_string_lossy().into_owned()),
        };

        let (cmd, rel) = rclone_datei_befehl(&ziel, &wurzel, "T3/Blatt 5.pdf").unwrap();
        assert_eq!(rel, "T3/Blatt 5.pdf");
        assert_eq!(
            cmd,
            vec![
                "rclone",
                "copy",
                "gdrive:Uni/T3/Blatt 5.pdf",
                &wurzel.join("T3").to_string_lossy(),
            ]
        );

        let (cmd_gdoc, rel_gdoc) =
            rclone_datei_befehl(&ziel, &wurzel, "T3/Protokoll.gdoc").unwrap();
        assert_eq!(rel_gdoc, "T3/Protokoll.pdf");
        assert_eq!(
            cmd_gdoc,
            vec![
                "rclone",
                "copy",
                "--drive-export-formats",
                "pdf",
                "gdrive:Uni/T3/Protokoll.pdf",
                &wurzel.join("T3").to_string_lossy(),
            ]
        );

        // Remote without subpath (`gdrive:`) and file at vault root.
        let ziel_root = RcloneZiel {
            programm: "rclone".into(),
            remote: "gdrive:".into(),
            lokal: None,
        };
        let (cmd_sheet, rel_sheet) =
            rclone_datei_befehl(&ziel_root, &wurzel, "Tabelle.gsheet").unwrap();
        assert_eq!(rel_sheet, "Tabelle.pdf");
        assert_eq!(
            cmd_sheet,
            vec![
                "rclone",
                "copy",
                "--drive-export-formats",
                "pdf",
                "gdrive:Tabelle.pdf",
                &wurzel.to_string_lossy(),
            ]
        );

        // Vault root is a subfolder of the synced local root.
        let ziel_parent = RcloneZiel {
            programm: "rclone".into(),
            remote: "gdrive:Root".into(),
            lokal: Some(tmp.path().to_string_lossy().into_owned()),
        };
        let (cmd_sub, rel_sub) =
            rclone_datei_befehl(&ziel_parent, &wurzel, "T3/Vortrag.gslides").unwrap();
        assert_eq!(rel_sub, "T3/Vortrag.pdf");
        assert_eq!(
            cmd_sub,
            vec![
                "rclone",
                "copy",
                "--drive-export-formats",
                "pdf",
                "gdrive:Root/Uni/T3/Vortrag.pdf",
                &wurzel.join("T3").to_string_lossy(),
            ]
        );

        // Path traversal must be rejected.
        assert!(rclone_datei_befehl(&ziel, &wurzel, "../geheim.pdf").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn downloads_missing_file_and_exports_google_doc_as_pdf_and_classifies_errors() {
        use std::os::unix::fs::PermissionsExt;

        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/fehlt.pdf", "%PDF-1.4\nalt\n");
        datei(drive.path(), "T3/Protokoll.gdoc", "{\"url\":\"...\"}");
        let vault_id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, vault_id).unwrap();
        let k_pdf = nach_pfad(&v, vault_id)["T3/fehlt.pdf"].kennung;
        let k_gdoc = nach_pfad(&v, vault_id)["T3/Protokoll.gdoc"].kennung;

        // Remove both from disk so they are "kommt noch".
        std::fs::remove_file(drive.path().join("T3/fehlt.pdf")).unwrap();
        std::fs::remove_file(drive.path().join("T3/Protokoll.gdoc")).unwrap();
        assert!(!nach_pfad(&v, vault_id)["T3/fehlt.pdf"].da);
        assert!(!nach_pfad(&v, vault_id)["T3/Protokoll.gdoc"].da);

        // Empty Drive command -> classified error.
        drive_befehl_setzen(&v, &[]).unwrap();
        let err = datei_herunterladen(&v, vault_id, k_pdf).unwrap_err();
        assert_eq!(err.schritt, "drive");
        assert!(!err.grund.is_empty());

        // Fake rclone script that writes the requested file into the target folder.
        let bin_dir = tempfile::tempdir().unwrap();
        let fake_rclone = bin_dir.path().join("rclone");
        std::fs::write(
            &fake_rclone,
            "#!/bin/sh\n\
             if [ \"$1\" != \"copy\" ]; then exit 2; fi\n\
             shift\n\
             export_pdf=0\n\
             if [ \"$1\" = \"--drive-export-formats\" ] && [ \"$2\" = \"pdf\" ]; then\n\
               export_pdf=1\n\
               shift 2\n\
             fi\n\
             src=\"$1\"\n\
             dst=\"$2\"\n\
             name=\"$(basename \"$src\")\"\n\
             if [ \"$FAKE_FAIL\" = \"offline\" ]; then\n\
               echo \"dial tcp: lookup www.googleapis.com: no such host\" >&2\n\
               exit 1\n\
             fi\n\
             mkdir -p \"$dst\"\n\
             printf '%%PDF-1.4\\nexport=%s\\n' \"$export_pdf\" > \"$dst/$name\"\n",
        )
        .unwrap();
        std::fs::set_permissions(&fake_rclone, std::fs::Permissions::from_mode(0o755)).unwrap();

        drive_befehl_setzen(
            &v,
            &[
                fake_rclone.to_string_lossy().into_owned(),
                "bisync".into(),
                "gdrive:Uni".into(),
                drive.path().to_string_lossy().into_owned(),
            ],
        )
        .unwrap();

        // 1. Normal missing file: returns the same ID and is now on disk.
        let geladen_pdf = datei_herunterladen(&v, vault_id, k_pdf).unwrap();
        assert_eq!(geladen_pdf, k_pdf);
        assert!(nach_pfad(&v, vault_id)["T3/fehlt.pdf"].da);
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/fehlt.pdf")).unwrap(),
            "%PDF-1.4\nexport=0\n"
        );

        // 2. Missing Google Doc: exported as PDF alongside the entry, returns the new PDF's ID.
        let geladen_gdoc = datei_herunterladen(&v, vault_id, k_gdoc).unwrap();
        assert_ne!(geladen_gdoc, k_gdoc);
        let liste = nach_pfad(&v, vault_id);
        let neues_pdf = &liste["T3/Protokoll.pdf"];
        assert_eq!(neues_pdf.kennung, geladen_gdoc);
        assert!(neues_pdf.da);
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/Protokoll.pdf")).unwrap(),
            "%PDF-1.4\nexport=1\n"
        );

        // 3. Failing rclone: classified via fehler_einordnen.
        let fail_dir = bin_dir.path().join("fail");
        std::fs::create_dir_all(&fail_dir).unwrap();
        let fail_rclone = fail_dir.join("rclone");
        std::fs::write(
            &fail_rclone,
            "#!/bin/sh\necho 'dial tcp: lookup www.googleapis.com: no such host' >&2\nexit 1\n",
        )
        .unwrap();
        std::fs::set_permissions(&fail_rclone, std::fs::Permissions::from_mode(0o755)).unwrap();
        drive_befehl_setzen(
            &v,
            &[
                fail_rclone.to_string_lossy().into_owned(),
                "bisync".into(),
                "gdrive:Uni".into(),
                drive.path().to_string_lossy().into_owned(),
            ],
        )
        .unwrap();
        let netz_err = datei_herunterladen(&v, vault_id, k_pdf).unwrap_err();
        assert_eq!(netz_err.schritt, "drive");
        assert_eq!(netz_err.ursache, AbgleichUrsache::KeinNetz);
    }

    #[test]
    fn datei_pfad_resolves_file_inside_vault_and_rejects_missing_or_outside() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Blatt 5.pdf", "%PDF-1.4\nok\n");
        let vault_id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, vault_id).unwrap();
        let k_pdf = nach_pfad(&v, vault_id)["T3/Blatt 5.pdf"].kennung;

        let echt = datei_pfad(&v, vault_id, k_pdf).unwrap();
        assert!(!echt.to_string_lossy().starts_with(r"\\?\"));
        assert_eq!(
            echt,
            ohne_verbatim(&std::fs::canonicalize(drive.path().join("T3/Blatt 5.pdf")).unwrap())
        );
        // Unknown file or unknown vault must be rejected.
        assert!(datei_pfad(&v, vault_id, Id::new()).is_err());
        assert!(datei_pfad(&v, Id::new(), k_pdf).is_err());

        // Missing file ("kommt noch") must be rejected.
        std::fs::remove_file(drive.path().join("T3/Blatt 5.pdf")).unwrap();
        assert!(datei_pfad(&v, vault_id, k_pdf).is_err());

        // A tampered log entry escaping the vault (`..`) must be rejected.
        let aussen = tempfile::tempdir().unwrap();
        datei(aussen.path(), "geheim.txt", "secret");
        let boese_id = Id::new();
        anhaengen(
            &v,
            vec![ereignis(json!({
                "art": "datei_neu",
                "vault": vault_id.to_string(),
                "datei": boese_id.to_string(),
                "pfad": "../geheim.txt",
                "groesse": 6,
                "geaendert": 1
            }))],
        )
        .unwrap();
        assert!(datei_pfad(&v, vault_id, boese_id).is_err());

        #[cfg(unix)]
        {
            let ziel = drive.path().join("T3/Blatt 5.pdf");
            std::os::unix::fs::symlink(aussen.path().join("geheim.txt"), &ziel).unwrap();
            assert!(datei_pfad(&v, vault_id, k_pdf).is_err());
        }
    }

    #[test]
    fn drive_befehl_defaults_empty_on_non_linux_and_drops_stale_systemd_default() {
        let linux_std: Vec<String> = LINUX_DRIVE_STANDARD
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        assert_eq!(drive_befehl_aus(None, true), linux_std);
        assert_eq!(
            drive_befehl_aus(Some(Vec::new()), true),
            Vec::<String>::new()
        );

        // On Windows/macOS/Android there is no `systemctl`: unset and stale Linux defaults stay empty.
        assert_eq!(drive_befehl_aus(None, false), Vec::<String>::new());
        assert_eq!(
            drive_befehl_aus(Some(linux_std), false),
            Vec::<String>::new()
        );

        // An explicit Windows rclone command is preserved.
        let win_rclone = vec![
            "rclone.exe".to_string(),
            "bisync".to_string(),
            "gdrive:Uni".to_string(),
            r"G:\Meine Ablage\Uni".to_string(),
        ];
        assert_eq!(
            drive_befehl_aus(Some(win_rclone.clone()), false),
            win_rclone
        );
    }

    #[test]
    fn windows_verbatim_root_is_stripped_and_subfolder_paths_join_cleanly() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;

        // Simulate an older Windows `.lern/dateien.json` holding a verbatim `\\?\` path.
        let verbatim = format!(r"\\?\{}", r"G:\Meine Ablage\01-Uni");
        merke_wurzel(&v, id, Some(Path::new(&verbatim))).unwrap();
        assert_eq!(
            wurzel(&v, id).unwrap(),
            PathBuf::from(r"G:\Meine Ablage\01-Uni")
        );
        let dv = vaults(&v)
            .unwrap()
            .into_iter()
            .find(|d| d.id == id)
            .unwrap();
        assert_eq!(dv.pfad.as_deref(), Some(r"G:\Meine Ablage\01-Uni"));

        // Component-wise join avoids embedding `/` into a root path.
        assert_eq!(
            pfad_unter(Path::new("/uni"), "T3/Skripte/Blatt 1.pdf"),
            PathBuf::from("/uni")
                .join("T3")
                .join("Skripte")
                .join("Blatt 1.pdf")
        );

        // `rclone_datei_befehl` strips `\\?\` from the destination folder.
        let ziel = RcloneZiel {
            programm: "rclone.exe".into(),
            remote: "gdrive:Uni".into(),
            lokal: None,
        };
        let (cmd, rel) =
            rclone_datei_befehl(&ziel, Path::new(r"\\?\G:\Uni"), "T3/Blatt 1.pdf").unwrap();
        assert_eq!(rel, "T3/Blatt 1.pdf");
        assert!(!cmd.last().unwrap().starts_with(r"\\?\"));
    }

    #[cfg(unix)]
    #[test]
    fn einlesen_skips_unreadable_subfolder_but_still_reports_missing_root() {
        use std::os::unix::fs::PermissionsExt;

        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Skript.pdf", "pdf");
        let gesperrt = drive.path().join("System Volume Information");
        std::fs::create_dir(&gesperrt).unwrap();
        datei(&gesperrt, "intern.dat", "x");
        let id = einrichten(&v, drive.path()).unwrap().id;

        std::fs::set_permissions(&gesperrt, std::fs::Permissions::from_mode(0o000)).unwrap();
        let kann_lesen = std::fs::read_dir(&gesperrt).is_ok();
        let res = einlesen(&v, id);
        let ordner = ordner_liste(&v, id);
        std::fs::set_permissions(&gesperrt, std::fs::Permissions::from_mode(0o755)).unwrap();

        assert!(
            res.is_ok(),
            "unreadable subfolder must not abort scan: {res:?}"
        );
        assert!(
            ordner.is_ok(),
            "unreadable subfolder must not abort folder list: {ordner:?}"
        );
        if !kann_lesen {
            assert!(!ordner
                .unwrap()
                .iter()
                .any(|o| o == "System Volume Information"));
        }
        assert!(nach_pfad(&v, id).contains_key("T3/Skript.pdf"));

        // A missing vault root itself must still fail so the user sees OrdnerFehlt.
        let weg = tempfile::tempdir().unwrap();
        let weg_pfad = weg.path().to_path_buf();
        let id_weg = einrichten(&v, &weg_pfad).unwrap().id;
        drop(weg);
        assert!(einlesen(&v, id_weg).is_err());
    }

    #[test]
    fn sync_errors_classify_windows_messages_and_missing_commands() {
        // German Windows OS errors for missing drive/folder.
        let de_pfad = fehler_einordnen(
            "einlesen",
            "Studium: Das System kann den angegebenen Pfad nicht finden. (os error 3)",
        );
        assert_eq!(de_pfad.ursache, AbgleichUrsache::OrdnerFehlt);
        assert!(de_pfad.schritt_danach.contains("Einstellungen › Dateien"));

        let de_datei = fehler_einordnen(
            "einlesen",
            "Das System kann die angegebene Datei nicht finden. (os error 2)",
        );
        assert_eq!(de_datei.ursache, AbgleichUrsache::OrdnerFehlt);

        // Missing configured Drive command.
        let kein_cmd = fehler_einordnen("drive", "Befehl „systemctl“ nicht gefunden");
        assert!(kein_cmd.grund.contains("Google-Drive-Befehl"));
        assert!(kein_cmd.schritt_danach.contains("Einstellungen › Dateien"));
        assert_eq!(kein_cmd.text, "Befehl „systemctl“ nicht gefunden");

        // Empty Drive command when clicking "Jetzt laden".
        let leer_cmd = fehler_einordnen("drive", "Kein Google-Drive-Befehl eingerichtet.");
        assert!(leer_cmd.grund.contains("Google-Drive-Befehl"));
        assert!(leer_cmd.schritt_danach.contains("Einstellungen › Dateien"));

        // Missing Git on Windows.
        let kein_git = fehler_einordnen("gedaechtnis", crate::sync::GIT_FEHLT);
        assert!(kein_git.grund.contains("Git"));
        assert!(kein_git.schritt_danach.contains("Git"));

        // Windows sharing/lock violation on a file held by another program.
        let gesperrt = fehler_einordnen(
            "einlesen",
            "Der Prozess kann nicht auf die Datei zugreifen, da sie von einem anderen Prozess verwendet wird. (os error 32)",
        );
        assert!(gesperrt.grund.contains("ander"));
        assert!(gesperrt.schritt_danach.contains("erneut versuchen"));

        let lock_err = fehler_einordnen(
            "einlesen",
            "The process cannot access the file (os error 33)",
        );
        assert!(lock_err.grund.contains("ander"));

        // Non-interactive Git credential prompt failure on Windows (GCM_INTERACTIVE=never).
        let gcm_auth = fehler_einordnen(
            "gedaechtnis",
            "fatal: could not read Password for 'https://example@github.com': terminal prompts disabled",
        );
        assert_eq!(gcm_auth.ursache, AbgleichUrsache::AnmeldungAbgelaufen);
        assert!(gcm_auth.schritt_danach.contains("Einstellungen › Daten"));
    }

    #[test]
    fn ordner_liste_skips_hidden_partial_and_files_and_keeps_empty_nested_folders() {
        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "T3/Skript.pdf", "pdf");
        datei(drive.path(), "lose.md", "text");
        std::fs::create_dir_all(drive.path().join("leer/tief")).unwrap();
        std::fs::create_dir_all(drive.path().join(".versteckt/innen")).unwrap();
        std::fs::create_dir_all(drive.path().join("sync.partial/innen")).unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;
        assert_eq!(ordner_liste(&v, id).unwrap(), ["T3", "leer", "leer/tief"]);
    }

    #[cfg(unix)]
    #[test]
    fn drive_rename_with_changed_mtime_updates_entry_without_duplicate() {
        use std::os::unix::fs::PermissionsExt;

        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let alt = drive.path().join("T3/Skript_alt.pdf");
        let inhalt = format!("%PDF-1.4\n{}\n", "inhalt-skript-".repeat(300));
        assert!(inhalt.len() >= 4096);
        datei(drive.path(), "T3/Skript_alt.pdf", &inhalt);
        std::fs::File::options()
            .write(true)
            .open(&alt)
            .unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000))
            .unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        einlesen(&v, id).unwrap();
        let k = nach_pfad(&v, id)["T3/Skript_alt.pdf"].kennung;
        claude_uebernehmen(&v, id, k, "skript", Some("Vorlesung"), false).unwrap();
        assert!(lies(&v, id, k).is_ok());
        assert!(crate::datei_cache::global_enthaelt(&alt));

        // Simulate a Google Drive rename synced via rclone: old path removed, new path written
        // with identical byte size and a newer modification timestamp (portable POSIX touch).
        let bin_dir = tempfile::tempdir().unwrap();
        let fake_drive = bin_dir.path().join("fake-drive");
        std::fs::write(
            &fake_drive,
            format!(
                "#!/bin/sh\n\
                 set -eu\n\
                 mv '{}' '{}'\n\
                 touch '{}'\n",
                alt.display(),
                drive.path().join("T3/Skript_neu.pdf").display(),
                drive.path().join("T3/Skript_neu.pdf").display(),
            ),
        )
        .unwrap();
        std::fs::set_permissions(&fake_drive, std::fs::Permissions::from_mode(0o755)).unwrap();
        drive_befehl_setzen(&v, &[fake_drive.to_string_lossy().into_owned()]).unwrap();

        let a = abgleichen(&v, None);
        assert!(
            a.neu.is_empty(),
            "renamed PDF must not appear as new: {:?}",
            a.neu
        );
        let liste = nach_pfad(&v, id);
        assert_eq!(liste.len(), 1, "expected no duplicate entry: {liste:?}");
        let d = &liste["T3/Skript_neu.pdf"];
        assert!(d.da);
        assert_eq!(d.kennung, k);
        assert_eq!(d.art.as_deref(), Some("skript"));
        assert_eq!(d.cortex.as_deref(), Some("T3"));
        assert_eq!(d.herkunft.as_deref(), Some("Vorlesung"));
        assert!(!crate::datei_cache::global_enthaelt(&alt));

        // Updated mtime was persisted, so a follow-up scan records nothing.
        assert_eq!(
            einlesen(&v, id).unwrap(),
            Einlesen {
                gesamt: 1,
                neu: vec![],
                verschoben: 0,
            }
        );
    }

    #[test]
    fn drive_rename_preserves_local_edits_and_avoids_false_merges() {
        let setze_zeit = |p: &Path, secs: i64| {
            let t = UNIX_EPOCH + std::time::Duration::from_secs(secs as u64);
            std::fs::File::options()
                .write(true)
                .open(p)
                .unwrap()
                .set_modified(t)
                .unwrap();
        };
        let gross = |tag: &str, pad: usize| format!("%PDF-1.4\n{tag}\n{}", "x".repeat(pad));
        let lokal_alt = gross("alt-lokal1", 4100);
        let blatt_inhalt = gross("blatt-move1", 4120);
        let ambig_inhalt = gross("ambig-unique-1", 4140);
        let pass1_inhalt = gross("pass1-exakt-001", 4160);
        let gdoc_alt = r#"{"url":"https://docs.google.com/open?id=11111111111111111111111111111111111111111111","doc_id":"11111111111111111111111111111111111111111111","email":"a@b.invalid"}"#;
        let gdoc_neu = r#"{"url":"https://docs.google.com/open?id=22222222222222222222222222222222222222222222","doc_id":"22222222222222222222222222222222222222222222","email":"a@b.invalid"}"#;
        assert_eq!(gdoc_alt.len(), gdoc_neu.len());

        let (_g, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let id = einrichten(&v, drive.path()).unwrap().id;
        datei(drive.path(), "T3/Lokal.pdf", &lokal_alt);
        datei(drive.path(), "T3/Blatt.pdf", &blatt_inhalt);
        datei(drive.path(), "T3/Versch.pdf", "%PDF-1.4\nversch-round\n");
        datei(drive.path(), "T3/LeerAlt.md", "");
        datei(drive.path(), "T3/Doc.gdoc", "%PDF-1.4\ndoc-same-size\n");
        datei(drive.path(), "T3/Alt.gdoc", gdoc_alt);
        datei(drive.path(), "T3/Notiz1.md", "zwolf-byte-1");
        datei(drive.path(), "T3/notiz.md", "dreizehn-by-1");
        datei(drive.path(), "T3/Eindeutig.pdf", &ambig_inhalt);
        datei(drive.path(), "T3/Pass1.pdf", &pass1_inhalt);
        for rel in [
            "T3/Lokal.pdf",
            "T3/Blatt.pdf",
            "T3/Versch.pdf",
            "T3/LeerAlt.md",
            "T3/Doc.gdoc",
            "T3/Alt.gdoc",
            "T3/Notiz1.md",
            "T3/notiz.md",
            "T3/Eindeutig.pdf",
            "T3/Pass1.pdf",
        ] {
            setze_zeit(&drive.path().join(rel), 1_700_000_000);
        }
        einlesen(&v, id).unwrap();
        let vorher = nach_pfad(&v, id);
        let k_lokal = vorher["T3/Lokal.pdf"].kennung;
        let k_blatt = vorher["T3/Blatt.pdf"].kennung;
        let k_versch = vorher["T3/Versch.pdf"].kennung;
        let k_pass1 = vorher["T3/Pass1.pdf"].kennung;

        // 1. Local edits kept alongside a remote file with the old size: no data loss.
        datei(drive.path(), "T3/Lokal.pdf", "%PDF-1.4\nlokal-geaendert!\n");
        setze_zeit(&drive.path().join("T3/Lokal.pdf"), 1_700_000_200);
        datei(drive.path(), "T3/RemoteNeu.pdf", &lokal_alt);
        setze_zeit(&drive.path().join("T3/RemoteNeu.pdf"), 1_700_000_120);

        // 2. Move of a >= 4096-byte PDF to another folder keeping the file name, weeks later.
        std::fs::create_dir_all(drive.path().join("T4")).unwrap();
        std::fs::rename(
            drive.path().join("T3/Blatt.pdf"),
            drive.path().join("T4/Blatt.pdf"),
        )
        .unwrap();
        setze_zeit(
            &drive.path().join("T4/Blatt.pdf"),
            1_700_000_000 + 21 * 86_400,
        );

        // 3. Move + rename across folders with 1s timestamp rounding.
        std::fs::rename(
            drive.path().join("T3/Versch.pdf"),
            drive.path().join("T4/Versch_final.pdf"),
        )
        .unwrap();
        setze_zeit(&drive.path().join("T4/Versch_final.pdf"), 1_700_000_001);

        // 4. Empty 0-byte files must not merge across different names and timestamps.
        std::fs::remove_file(drive.path().join("T3/LeerAlt.md")).unwrap();
        datei(drive.path(), "T3/LeerNeu.md", "");
        setze_zeit(&drive.path().join("T3/LeerNeu.md"), 1_700_000_120);

        // 5. Different extension with identical byte size must not merge.
        std::fs::remove_file(drive.path().join("T3/Doc.gdoc")).unwrap();
        datei(drive.path(), "T3/Doc.pdf", "%PDF-1.4\ndoc-same-size\n");
        setze_zeit(&drive.path().join("T3/Doc.pdf"), 1_700_000_120);

        // 6. Google Docs stubs with identical extension and byte size must not merge even within 1s.
        std::fs::remove_file(drive.path().join("T3/Alt.gdoc")).unwrap();
        datei(drive.path(), "T3/Neu.gdoc", gdoc_neu);
        setze_zeit(&drive.path().join("T3/Neu.gdoc"), 1_700_000_001);

        // 7. Small equal-sized .md notes created weeks apart (same folder or same name) stay separate.
        std::fs::remove_file(drive.path().join("T3/Notiz1.md")).unwrap();
        datei(drive.path(), "T3/Notiz2.md", "zwolf-byte-2");
        setze_zeit(
            &drive.path().join("T3/Notiz2.md"),
            1_700_000_000 + 21 * 86_400,
        );
        std::fs::remove_file(drive.path().join("T3/notiz.md")).unwrap();
        datei(drive.path(), "T4/notiz.md", "dreizehn-by-2");
        setze_zeit(
            &drive.path().join("T4/notiz.md"),
            1_700_000_000 + 21 * 86_400,
        );

        // 8. Ambiguous (1 missing, 2 new files with same size) must not guess.
        std::fs::remove_file(drive.path().join("T3/Eindeutig.pdf")).unwrap();
        datei(drive.path(), "T3/EindA.pdf", &ambig_inhalt);
        datei(drive.path(), "T3/EindB.pdf", &ambig_inhalt);
        setze_zeit(&drive.path().join("T3/EindA.pdf"), 1_700_000_120);
        setze_zeit(&drive.path().join("T3/EindB.pdf"), 1_700_000_121);

        // 9. Exact (size, mtime) match wins over a second file with shifted mtime.
        std::fs::rename(
            drive.path().join("T3/Pass1.pdf"),
            drive.path().join("T3/Pass1Exakt.pdf"),
        )
        .unwrap();
        setze_zeit(&drive.path().join("T3/Pass1Exakt.pdf"), 1_700_000_000);
        datei(drive.path(), "T3/Pass1Anders.pdf", &pass1_inhalt);
        setze_zeit(&drive.path().join("T3/Pass1Anders.pdf"), 1_700_000_120);

        let r = einlesen(&v, id).unwrap();
        assert_eq!(r.verschoben, 3, "expected Blatt, Versch and Pass1");
        let nachher = nach_pfad(&v, id);

        // Local edits preserved untouched alongside remote file.
        assert!(nachher["T3/Lokal.pdf"].da);
        assert_eq!(nachher["T3/Lokal.pdf"].kennung, k_lokal);
        assert_eq!(
            std::fs::read_to_string(drive.path().join("T3/Lokal.pdf")).unwrap(),
            "%PDF-1.4\nlokal-geaendert!\n"
        );
        assert!(nachher["T3/RemoteNeu.pdf"].da);
        assert_ne!(nachher["T3/RemoteNeu.pdf"].kennung, k_lokal);

        // Moves recognised cleanly with original IDs and no old ghost entries.
        assert!(!nachher.contains_key("T3/Blatt.pdf"));
        assert_eq!(nachher["T4/Blatt.pdf"].kennung, k_blatt);
        assert!(!nachher.contains_key("T3/Versch.pdf"));
        assert_eq!(nachher["T4/Versch_final.pdf"].kennung, k_versch);

        // Empty files, different extensions, Google Docs stubs, small notes weeks apart,
        // and ambiguous candidates stayed separate.
        assert!(nachher.contains_key("T3/LeerAlt.md") && !nachher["T3/LeerAlt.md"].da);
        assert!(nachher.contains_key("T3/LeerNeu.md") && nachher["T3/LeerNeu.md"].da);
        assert!(nachher.contains_key("T3/Doc.gdoc") && !nachher["T3/Doc.gdoc"].da);
        assert!(nachher.contains_key("T3/Doc.pdf") && nachher["T3/Doc.pdf"].da);
        assert!(nachher.contains_key("T3/Alt.gdoc") && !nachher["T3/Alt.gdoc"].da);
        assert!(nachher.contains_key("T3/Neu.gdoc") && nachher["T3/Neu.gdoc"].da);
        assert!(nachher.contains_key("T3/Notiz1.md") && !nachher["T3/Notiz1.md"].da);
        assert!(nachher.contains_key("T3/Notiz2.md") && nachher["T3/Notiz2.md"].da);
        assert!(nachher.contains_key("T3/notiz.md") && !nachher["T3/notiz.md"].da);
        assert!(nachher.contains_key("T4/notiz.md") && nachher["T4/notiz.md"].da);
        assert!(nachher.contains_key("T3/Eindeutig.pdf") && !nachher["T3/Eindeutig.pdf"].da);
        assert!(nachher.contains_key("T3/EindA.pdf") && nachher.contains_key("T3/EindB.pdf"));

        // Exact Pass 1 match won.
        assert!(!nachher.contains_key("T3/Pass1.pdf"));
        assert_eq!(nachher["T3/Pass1Exakt.pdf"].kennung, k_pass1);
        assert!(nachher.contains_key("T3/Pass1Anders.pdf"));
        assert_ne!(nachher["T3/Pass1Anders.pdf"].kennung, k_pass1);
    }

    #[test]
    fn rueckverweise_skips_oversized_markdown_files() {
        let (_d, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "Ziel.md", "# Ziel\n");
        datei(drive.path(), "Klein.md", "Siehe [[Ziel]]\n");
        let mut gross = "Siehe [[Ziel]]\n".to_string();
        gross.push_str(&"a".repeat(crate::lesen::MAX_BYTES as usize));
        datei(drive.path(), "Gross.md", &gross);

        let vid = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, vid).unwrap();
        let alle = nach_pfad(&v, vid);
        let treffer = rueckverweise(&v, vid, alle["Ziel.md"].kennung).unwrap();
        let pfade: Vec<&str> = treffer.iter().map(|d| d.pfad.as_str()).collect();
        assert_eq!(pfade, vec!["Klein.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn rueckverweise_ignores_symlinks_escaping_the_vault() {
        use std::os::unix::fs::symlink;
        let (_d, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let aussen = tempfile::tempdir().unwrap();
        datei(drive.path(), "Ziel.md", "# Ziel\n");
        datei(drive.path(), "Normal.md", "Siehe [[Ziel]]\n");
        datei(drive.path(), "Getauscht.md", "Erst normal\n");
        datei(aussen.path(), "geheim.md", "Siehe [[Ziel]]\n");

        let vid = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, vid).unwrap();
        // Replace a tracked regular file with a symlink pointing outside the Datei-Vault.
        std::fs::remove_file(drive.path().join("Getauscht.md")).unwrap();
        symlink(
            aussen.path().join("geheim.md"),
            drive.path().join("Getauscht.md"),
        )
        .unwrap();

        let alle = nach_pfad(&v, vid);
        let treffer = rueckverweise(&v, vid, alle["Ziel.md"].kennung).unwrap();
        let pfade: Vec<&str> = treffer.iter().map(|d| d.pfad.as_str()).collect();
        assert_eq!(pfade, vec!["Normal.md"]);
    }

    #[test]
    fn anlegen_and_hineinlegen_roll_back_written_file_when_einlesen_fails() {
        let (_d, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        let aussen = tempfile::tempdir().unwrap();
        let quelle = aussen.path().join("Quelle.pdf");
        std::fs::write(&quelle, b"%PDF-1.4\n").unwrap();

        let vid = einrichten(&v, drive.path()).unwrap().id;
        // Block the dateien log directory with a file so `einlesen` fails after `write_atomic_new`.
        let log_ordner = v.path(ORDNER);
        if log_ordner.exists() {
            std::fs::remove_dir_all(&log_ordner).unwrap();
        }
        std::fs::write(&log_ordner, b"block").unwrap();

        assert!(anlegen(&v, vid, "Neu.md", b"# Neu\n").is_err());
        assert!(!drive.path().join("Neu.md").exists());

        assert!(hineinlegen(&v, vid, &quelle, "").is_err());
        assert!(!drive.path().join("Quelle.pdf").exists());
    }

    #[test]
    fn rueckverweise_caches_targets_and_invalidates_on_change() {
        let (_d, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        datei(drive.path(), "Ziel.md", "# Ziel\n");
        datei(drive.path(), "A.md", "Verweist auf [[Ziel]]\n");
        datei(drive.path(), "B.md", "Ohne Link\n");

        let vid = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, vid).unwrap();
        let alle = nach_pfad(&v, vid);
        let ziel = alle["Ziel.md"].kennung;

        RUECKVERWEIS_GELESEN.with(|n| n.set(0));
        let erst: Vec<String> = rueckverweise(&v, vid, ziel)
            .unwrap()
            .into_iter()
            .map(|d| d.pfad)
            .collect();
        assert_eq!(erst, vec!["A.md"]);
        assert_eq!(
            RUECKVERWEIS_GELESEN.with(|n| n.get()),
            2,
            "first call reads both candidate .md files"
        );

        RUECKVERWEIS_GELESEN.with(|n| n.set(0));
        let zweit: Vec<String> = rueckverweise(&v, vid, ziel)
            .unwrap()
            .into_iter()
            .map(|d| d.pfad)
            .collect();
        assert_eq!(zweit, vec!["A.md"]);
        assert_eq!(
            RUECKVERWEIS_GELESEN.with(|n| n.get()),
            0,
            "second call hits backlink cache without reading .md files"
        );

        // Modify B.md (length changes) -> only B.md is re-read.
        datei(drive.path(), "B.md", "Jetzt ebenfalls [[Ziel]] verlinkt\n");
        RUECKVERWEIS_GELESEN.with(|n| n.set(0));
        let dritt: Vec<String> = rueckverweise(&v, vid, ziel)
            .unwrap()
            .into_iter()
            .map(|d| d.pfad)
            .collect();
        assert_eq!(dritt, vec!["A.md", "B.md"]);
        assert_eq!(
            RUECKVERWEIS_GELESEN.with(|n| n.get()),
            1,
            "only the changed .md file is re-read"
        );

        // Modify A.md via text_schreiben (atomic write removes link) -> only A.md is re-read.
        text_schreiben(
            &v,
            vid,
            alle["A.md"].kennung,
            "Verweist auf [[Ziel]]\n",
            "Kein Verweis mehr   \n",
        )
        .unwrap();
        RUECKVERWEIS_GELESEN.with(|n| n.set(0));
        let viert: Vec<String> = rueckverweise(&v, vid, ziel)
            .unwrap()
            .into_iter()
            .map(|d| d.pfad)
            .collect();
        assert_eq!(viert, vec!["B.md"]);
        assert_eq!(
            RUECKVERWEIS_GELESEN.with(|n| n.get()),
            1,
            "atomic edit invalidates only the edited .md file"
        );
    }

    #[test]
    fn single_file_ops_skip_full_vault_scan_on_large_vault() {
        let (_d, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("T3")).unwrap();
        for i in 0..250 {
            datei(
                drive.path(),
                &format!("Archiv/Ordner_{}/Datei_{i:03}.txt", i % 10),
                "inhalt\n",
            );
        }
        let vid = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, vid, "T3", Schalter::Cortex, true).unwrap();
        einlesen(&v, vid).unwrap();

        // Untracked file placed on disk after initial scan: single-file ops must not scan it in.
        datei(drive.path(), "Unbekannt.txt", "nicht eingelesen\n");

        let notiz_id = notiz_anlegen(&v, vid, "T3/Schnell.md").unwrap();
        let s = stand_von(&v, vid).unwrap();
        assert!(s.dateien.contains_key(&notiz_id));
        assert_eq!(s.dateien[&notiz_id].art.as_deref(), Some("notiz"));
        assert_eq!(s.dateien[&notiz_id].cortex.as_deref(), Some("T3"));
        assert!(
            !s.nach_pfad().contains_key("Unbekannt.txt"),
            "notiz_anlegen must not run a full-vault einlesen scan"
        );

        let aussen = tempfile::tempdir().unwrap();
        let quelle = aussen.path().join("Uebung_01.pdf");
        std::fs::write(&quelle, b"%PDF-1.4\n").unwrap();
        let drop_id = hineinlegen(&v, vid, &quelle, "T3").unwrap();
        let s = stand_von(&v, vid).unwrap();
        assert!(s.dateien.contains_key(&drop_id));
        assert_eq!(s.dateien[&drop_id].art, None);
        assert!(
            !s.nach_pfad().contains_key("Unbekannt.txt"),
            "hineinlegen must not run a full-vault einlesen scan"
        );

        GEPRUEFT.with(|n| n.set(0));
        vorschlag_uebernehmen(&v, vid, drop_id, "skript", Some("T3")).unwrap();
        assert_eq!(
            GEPRUEFT.with(|n| n.get()),
            0,
            "vorschlag_uebernehmen must not scan all files via dateien()"
        );
        let s = stand_von(&v, vid).unwrap();
        assert_eq!(s.dateien[&drop_id].art.as_deref(), Some("skript"));
        assert_eq!(s.dateien[&drop_id].cortex.as_deref(), Some("T3"));
        let wie: Vec<_> = ereignisse(&v)
            .unwrap()
            .events
            .iter()
            .filter_map(|e| text(e, "vorschlag").map(str::to_string))
            .collect();
        assert_eq!(wie, ["geaendert"]);
    }

    #[test]
    fn baum_daten_collects_files_folders_and_switches_in_single_pass() {
        let (_d, v) = geraet("pc");
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("09-Optik/Leer")).unwrap();
        std::fs::create_dir_all(drive.path().join("00_Inbox/Unter")).unwrap();
        datei(drive.path(), "09-Optik/Skript.pdf", "%PDF");
        datei(drive.path(), "00_Inbox/Lose.md", "# Lose\n");

        let vid = einrichten(&v, drive.path()).unwrap().id;
        schalter_setzen(&v, vid, "09-Optik", Schalter::Cortex, true).unwrap();
        schalter_setzen(&v, vid, "00_Inbox", Schalter::Verschieben, true).unwrap();
        einlesen(&v, vid).unwrap();
        // Remove one known file from disk so `da: false` is covered too.
        std::fs::remove_file(drive.path().join("00_Inbox/Lose.md")).unwrap();

        GEPRUEFT.with(|n| n.set(0));
        let baum = baum_daten(&v, vid).unwrap();
        assert_eq!(
            GEPRUEFT.with(|n| n.get()),
            0,
            "baum_daten must not run per-file dateien() stats"
        );
        assert_eq!(baum.ordner, ordner_liste(&v, vid).unwrap());
        assert_eq!(baum.cortex, vec!["09-Optik"]);
        assert_eq!(baum.verschieben, vec!["00_Inbox", "00_Inbox/Unter"]);
        assert_eq!(baum.dateien, dateien(&v, vid).unwrap());
        assert!(baum
            .dateien
            .iter()
            .any(|d| d.pfad == "09-Optik/Skript.pdf" && d.da));
        assert!(baum
            .dateien
            .iter()
            .any(|d| d.pfad == "00_Inbox/Lose.md" && !d.da));
    }
}
