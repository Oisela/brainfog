//! Read-only adapter for the data folder of LearnHarness in format v1 (`docs/LEHRMOTOR-SPEZ.md`,
//! section 7). Its statements and chains become node proposals in `eingang/knoten/`, with the
//! LearnHarness session as origin in `quellen`. Nothing reaches `knoten/` without confirmation.
//!
//! Only the files named in the spec are opened, and only for reading: nothing in the foreign
//! folder is ever written, and `auth.json` next to it (it holds the API key) is never opened;
//! symbolic links to files or folders are skipped so that none can lead there. A
//! newer format version is refused, because its fields may mean something else and a wrong
//! import is worse than none.

use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use serde_yaml::Value as Yaml;

use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::gehirn::{fremd_id_gueltig, Gehirn, Quelle};
use crate::objekte::Objekt;
use crate::{slug, Id, Vault};

/// Highest format version of LearnHarness this adapter understands.
pub const FORMAT_VERSION: u64 = 1;
/// Folder of the node proposals, relative to the vault.
pub const ZIEL: &str = "eingang/knoten";
/// Longest title cut from a statement when LearnHarness has no short name for it.
const TITEL_ZEICHEN: usize = 80;

/// Where a statement or chain came from: a session (or note source) and maybe a message in it.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Herkunft {
    pub sitzung: String,
    /// `None` if LearnHarness only knows the session (empty `messageId`).
    pub nachricht: Option<String>,
}

/// A statement after merging all lines with its ID.
#[derive(Debug, Clone, PartialEq)]
pub struct Aussage {
    pub id: String,
    pub name: String,
    pub aussage: String,
    pub aliase: Vec<String>,
    /// `createdAt` of its first line with a readable time, in ms since the epoch. Only for
    /// showing; it must never enter [`knoten_id`], which LearnHarness may later add lines to.
    pub erstellt: Option<u64>,
    pub herkunft: Vec<Herkunft>,
}

impl Aussage {
    fn alias(&mut self, text: String) {
        if !text.is_empty() && text != self.aussage && !self.aliase.contains(&text) {
            self.aliase.push(text);
        }
    }
}

/// A chain: the premises only hold together; two justifications of one conclusion are two chains.
#[derive(Debug, Clone, PartialEq)]
pub struct Kette {
    /// Statement IDs, sorted and without duplicates.
    pub praemissen: Vec<String>,
    pub schluss: String,
    pub herkunft: Vec<Herkunft>,
}

/// What the proposals need from a session: enough to name it as origin.
#[derive(Debug, Clone, PartialEq)]
pub struct Sitzung {
    pub id: String,
    pub titel: String,
    /// `teach` or `practice` (a missing `kind` means teach).
    pub art: String,
    pub erstellt: Option<u64>,
}

/// Everything read from a data folder.
#[derive(Debug, Clone, Default)]
pub struct Daten {
    /// In the order of their first line in `nodes.jsonl`.
    pub aussagen: Vec<Aussage>,
    /// Merged and simplified, in the order of their first line in `chains.jsonl`.
    pub ketten: Vec<Kette>,
    /// Chains dropped because they follow from the others.
    pub vereinfacht: usize,
    pub sitzungen: BTreeMap<String, Sitzung>,
    /// Note sources: ID → file name. Only the name, because the full path shows the user's
    /// folders and proposals end up in a synced vault.
    pub notizen: BTreeMap<String, String>,
    /// Skipped lines and files. Reported, never fatal.
    pub warnungen: Vec<String>,
}

/// Reads a data folder (`%APPDATA%\LearnHarness\data` and the like; the folder above it works
/// too). Broken lines and files are skipped and reported. Fails only if the folder is not a
/// LearnHarness data folder or the graph has a format version newer than [`FORMAT_VERSION`].
pub fn lesen(ordner: &Path) -> Result<Daten> {
    let ordner = datenordner(ordner)?;
    let mut d = Daten::default();
    if let Some(graph) = unterordner(&ordner, "graph", &mut d.warnungen) {
        let format = graph.join("format.json");
        if let Some(bytes) = lies(&format, "graph/format.json", &mut d.warnungen)? {
            let fremd = |e: String| Error::ForeignData(format!("graph/format.json: {e}"));
            let wert: Value = serde_json::from_slice(&bytes).map_err(|e| fremd(e.to_string()))?;
            pruefe_version(wert.get("version")).map_err(fremd)?;
        }
        lies_aussagen(&graph.join("nodes.jsonl"), &mut d)?;
        lies_ketten(&graph.join("chains.jsonl"), &mut d)?;
        lies_notizquellen(&graph.join("sources.json"), &mut d)?;
    }
    if let Some(chats) = unterordner(&ordner, "chats", &mut d.warnungen) {
        lies_sitzungen(&chats, &mut d)?;
    }
    Ok(d)
}

/// `graph/` or `chats/` of the data folder, `None` if missing. A symbolic link or junction in
/// their place is skipped and reported, for the same reason as in [`lies`]: it could lead to
/// `auth.json` one level up.
fn unterordner(ordner: &Path, name: &str, w: &mut Vec<String>) -> Option<PathBuf> {
    let pfad = ordner.join(name);
    match std::fs::symlink_metadata(&pfad) {
        Ok(m) if m.is_dir() => Some(pfad),
        Ok(_) => {
            w.push(format!("{name}/: not a real folder, skipped"));
            None
        }
        Err(_) => None,
    }
}

/// The data folder itself, or its `data/` if the user picked the program folder above it.
fn datenordner(ordner: &Path) -> Result<PathBuf> {
    let ist_daten = |p: &Path| p.join("graph").is_dir() || p.join("chats").is_dir();
    if ist_daten(ordner) {
        return Ok(ordner.to_path_buf());
    }
    let data = ordner.join("data");
    if ist_daten(&data) {
        return Ok(data);
    }
    Err(Error::ForeignData(format!(
        "{} is not a LearnHarness data folder (no graph/ or chats/ in it)",
        ordner.display()
    )))
}

/// Spec: a missing version stamp means version 1; newer versions are refused.
fn pruefe_version(v: Option<&Value>) -> std::result::Result<(), String> {
    match v {
        None | Some(Value::Null) => Ok(()),
        Some(v) => match v.as_u64() {
            Some(n) if n <= FORMAT_VERSION => Ok(()),
            Some(n) => Err(format!(
                "format version {n} is newer than the supported {FORMAT_VERSION}"
            )),
            None => Err(format!("unreadable format version {v}")),
        },
    }
}

/// Bytes of a regular file, `None` if it is missing. Anything else (a symbolic link, a folder)
/// is skipped and reported, so a link cannot make the adapter read outside the data folder.
fn lies(pfad: &Path, name: &str, w: &mut Vec<String>) -> Result<Option<Vec<u8>>> {
    match std::fs::symlink_metadata(pfad) {
        Ok(m) if m.file_type().is_file() => std::fs::read(pfad).map(Some).map_err(io(pfad)),
        Ok(_) => {
            w.push(format!("{name}: not a regular file, skipped"));
            Ok(None)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// The JSON objects of a JSONL file with their line numbers. LearnHarness appends, so a crash
/// can leave a broken line; such lines are skipped and reported.
fn zeilen(
    pfad: &Path,
    name: &str,
    w: &mut Vec<String>,
) -> Result<Vec<(usize, Map<String, Value>)>> {
    let Some(bytes) = lies(pfad, name, w)? else {
        return Ok(Vec::new());
    };
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    let mut out = Vec::new();
    for (i, zeile) in bytes.split(|b| *b == b'\n').enumerate() {
        if zeile.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        match serde_json::from_slice::<Value>(zeile) {
            Ok(Value::Object(m)) => out.push((i + 1, m)),
            Ok(_) => w.push(format!("{name} line {}: not a JSON object, skipped", i + 1)),
            Err(e) => w.push(format!("{name} line {}: {e}, skipped", i + 1)),
        }
    }
    Ok(out)
}

/// Some old fields hold JSON as text (spec, section 7): such a list or object is decoded once.
fn entpackt(v: Option<&Value>) -> Option<Value> {
    match v? {
        Value::String(s) if s.trim_start().starts_with(['[', '{']) => serde_json::from_str(s).ok(),
        v => Some(v.clone()),
    }
}

fn text(m: &Map<String, Value>, key: &str) -> String {
    m.get(key)
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

/// A time in ms since the epoch, given as a number of ms or as RFC 3339 text. `None` if it is
/// neither, before 1970, or beyond 48 bits (after the year 10000, so surely a broken value).
fn zeit_ms(v: Option<&Value>) -> Option<u64> {
    let ms = match v? {
        Value::Number(n) => n.as_u64().or_else(|| {
            n.as_f64()
                .filter(|f| f.is_finite() && *f >= 0.0)
                .map(|f| f as u64)
        })?,
        Value::String(s) => match s.trim().parse::<u64>() {
            Ok(ms) => ms,
            Err(_) => {
                let t = DateTime::parse_from_rfc3339(s.trim()).ok()?;
                u64::try_from(t.timestamp_millis()).ok()?
            }
        },
        _ => return None,
    };
    (ms < 1 << 48).then_some(ms)
}

/// The `provenance` list. An entry whose IDs could not be written as a `quellen` entry is
/// skipped and reported.
fn herkunft(v: Option<&Value>, wo: &str, w: &mut Vec<String>) -> Vec<Herkunft> {
    let mut out = Vec::new();
    let liste = match entpackt(v) {
        None | Some(Value::Null) => return out,
        Some(Value::Array(liste)) => liste,
        Some(_) => {
            w.push(format!("{wo}: provenance is not a list, ignored"));
            return out;
        }
    };
    for eintrag in &liste {
        let feld = |k: &str| eintrag.get(k).and_then(Value::as_str).map(str::trim);
        let sitzung = feld("chatId").unwrap_or_default();
        let nachricht = feld("messageId").filter(|n| !n.is_empty());
        if !fremd_id_gueltig(sitzung) || nachricht.is_some_and(|n| !fremd_id_gueltig(n)) {
            w.push(format!(
                "{wo}: unusable provenance entry {eintrag}, skipped"
            ));
            continue;
        }
        let h = Herkunft {
            sitzung: sitzung.to_string(),
            nachricht: nachricht.map(str::to_string),
        };
        if !out.contains(&h) {
            out.push(h);
        }
    }
    out
}

fn vereinige(ziel: &mut Vec<Herkunft>, neu: Vec<Herkunft>) {
    for h in neu {
        if !ziel.contains(&h) {
            ziel.push(h);
        }
    }
}

/// `nodes.jsonl`, merged as in spec 4.2: the first line of an ID gives name, statement and date;
/// statements and aliases of later lines become aliases; origins are united.
fn lies_aussagen(pfad: &Path, d: &mut Daten) -> Result<()> {
    const NAME: &str = "graph/nodes.jsonl";
    let mut pos: BTreeMap<String, usize> = BTreeMap::new();
    for (nr, m) in zeilen(pfad, NAME, &mut d.warnungen)? {
        let wo = format!("{NAME} line {nr}");
        let id = text(&m, "id");
        if id.is_empty() {
            d.warnungen.push(format!("{wo}: no id, skipped"));
            continue;
        }
        let aliase: Vec<String> = match entpackt(m.get("aliases")) {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(l)) => l
                .iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_string())
                .collect(),
            Some(_) => {
                d.warnungen
                    .push(format!("{wo}: aliases is not a list, ignored"));
                Vec::new()
            }
        };
        let (name, aussage) = (text(&m, "name"), text(&m, "statement"));
        let erstellt = zeit_ms(m.get("createdAt"));
        let herkunft = herkunft(m.get("provenance"), &wo, &mut d.warnungen);
        let i = match pos.entry(id) {
            Entry::Vacant(e) => {
                d.aussagen.push(Aussage {
                    id: e.key().clone(),
                    name,
                    aussage,
                    aliase: Vec::new(),
                    erstellt,
                    herkunft,
                });
                *e.insert(d.aussagen.len() - 1)
            }
            Entry::Occupied(e) => {
                let i = *e.get();
                let a = &mut d.aussagen[i];
                // An empty first line names or states nothing, so the later one may fill in.
                if a.name.is_empty() {
                    a.name = name;
                }
                if a.aussage.is_empty() {
                    a.aussage = aussage;
                } else {
                    a.alias(aussage);
                }
                a.erstellt = a.erstellt.or(erstellt);
                vereinige(&mut a.herkunft, herkunft);
                i
            }
        };
        for alias in aliase {
            d.aussagen[i].alias(alias);
        }
    }
    let mut leer = Vec::new();
    d.aussagen.retain_mut(|a| {
        // A later line may have filled in a statement that an alias already repeated.
        a.aliase.retain(|x| *x != a.aussage);
        let ok = !(a.aussage.is_empty() && a.name.is_empty());
        if !ok {
            leer.push(format!("{NAME}: statement {} has no text, skipped", a.id));
        }
        ok
    });
    d.warnungen.extend(leer);
    Ok(())
}

/// `chains.jsonl`, merged as in spec 4.2: same sorted premises and same conclusion are one
/// chain (origins united; the chain's own ID is not needed). Chains with no premises, with their conclusion
/// among the premises or with an unknown statement are skipped and reported.
fn lies_ketten(pfad: &Path, d: &mut Daten) -> Result<()> {
    const NAME: &str = "graph/chains.jsonl";
    let bekannt: BTreeSet<String> = d.aussagen.iter().map(|a| a.id.clone()).collect();
    let mut ketten: Vec<Kette> = Vec::new();
    let mut pos: BTreeMap<(Vec<String>, String), usize> = BTreeMap::new();
    for (nr, m) in zeilen(pfad, NAME, &mut d.warnungen)? {
        let wo = format!("{NAME} line {nr}");
        let praemissen = match entpackt(m.get("premises")) {
            Some(Value::Array(l)) => l
                .iter()
                .map(|p| p.as_str().map(|s| s.trim().to_string()))
                .collect::<Option<Vec<String>>>(),
            _ => None,
        };
        let Some(mut praemissen) = praemissen else {
            d.warnungen
                .push(format!("{wo}: premises is not a list of ids, skipped"));
            continue;
        };
        praemissen.sort();
        praemissen.dedup();
        let schluss = text(&m, "conclusion");
        let fehler = if schluss.is_empty() {
            Some("no conclusion".to_string())
        } else if praemissen.is_empty() || praemissen.iter().any(String::is_empty) {
            Some("empty premise".to_string())
        } else if praemissen.contains(&schluss) {
            Some("concludes one of its own premises".to_string())
        } else {
            praemissen
                .iter()
                .chain([&schluss])
                .find(|x| !bekannt.contains(*x))
                .map(|x| format!("unknown statement {x}"))
        };
        if let Some(f) = fehler {
            d.warnungen.push(format!("{wo}: {f}, skipped"));
            continue;
        }
        let herkunft = herkunft(m.get("provenance"), &wo, &mut d.warnungen);
        match pos.entry((praemissen, schluss)) {
            Entry::Vacant(e) => {
                let (praemissen, schluss) = e.key().clone();
                e.insert(ketten.len());
                ketten.push(Kette {
                    praemissen,
                    schluss,
                    herkunft,
                });
            }
            Entry::Occupied(e) => vereinige(&mut ketten[*e.get()].herkunft, herkunft),
        }
    }
    let vorher = ketten.len();
    d.ketten = vereinfache(ketten);
    d.vereinfacht = vorher - d.ketten.len();
    Ok(())
}

/// Drops every chain whose conclusion already follows from its premises through the other
/// chains (spec 4.2): `[A,B] ⇒ X` and `[X,C] ⇒ Y` make `[A,B,C] ⇒ Y` superfluous, and a chain
/// with a proper subset of the premises is the simplest case of that. Long and late chains are
/// looked at first, so of two equivalent chains the shorter (or earlier) one stays.
pub(crate) fn vereinfache(ketten: Vec<Kette>) -> Vec<Kette> {
    let mut nutzer: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    let mut nach_schluss: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, k) in ketten.iter().enumerate() {
        for p in &k.praemissen {
            nutzer.entry(p).or_default().push(i);
        }
        nach_schluss.entry(&k.schluss).or_default().push(i);
    }
    let mut behalten = vec![true; ketten.len()];
    for gruppe in nach_schluss.values().filter(|g| g.len() > 1) {
        let mut reihe = gruppe.clone();
        reihe.sort_by_key(|&i| std::cmp::Reverse((ketten[i].praemissen.len(), i)));
        for &c in &reihe {
            let h = huelle(&ketten, &behalten, &nutzer, c);
            let folgt = gruppe.iter().any(|&k| {
                k != c && behalten[k] && ketten[k].praemissen.iter().all(|p| h.contains(p.as_str()))
            });
            if folgt {
                behalten[c] = false;
            }
        }
    }
    ketten
        .into_iter()
        .zip(behalten)
        .filter_map(|(k, b)| b.then_some(k))
        .collect()
}

/// Everything that follows from the premises of chain `ohne` through the kept chains other than
/// `ohne` itself (forward chaining: a chain fires once all of its premises are reached).
fn huelle<'a>(
    ketten: &'a [Kette],
    behalten: &[bool],
    nutzer: &BTreeMap<&str, Vec<usize>>,
    ohne: usize,
) -> BTreeSet<&'a str> {
    let mut offen: Vec<usize> = ketten.iter().map(|k| k.praemissen.len()).collect();
    let mut h = BTreeSet::new();
    let mut stapel: Vec<&str> = ketten[ohne].praemissen.iter().map(String::as_str).collect();
    while let Some(x) = stapel.pop() {
        if !h.insert(x) {
            continue;
        }
        for &i in nutzer.get(x).into_iter().flatten() {
            if i != ohne && behalten[i] {
                offen[i] -= 1;
                if offen[i] == 0 {
                    stapel.push(&ketten[i].schluss);
                }
            }
        }
    }
    h
}

/// `sources.json`: note sources by ID, kept only with their file name.
fn lies_notizquellen(pfad: &Path, d: &mut Daten) -> Result<()> {
    const NAME: &str = "graph/sources.json";
    let Some(bytes) = lies(pfad, NAME, &mut d.warnungen)? else {
        return Ok(());
    };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(Value::Object(m)) => {
            for (id, q) in m {
                let datei = q
                    .get("filePath")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                d.notizen.insert(id, dateiname(datei));
            }
        }
        Ok(_) => d
            .warnungen
            .push(format!("{NAME}: not a JSON object, ignored")),
        Err(e) => d.warnungen.push(format!("{NAME}: {e}, ignored")),
    }
    Ok(())
}

/// Last part of a path from any system (`\` on Windows, `/` elsewhere).
pub(crate) fn dateiname(pfad: &str) -> String {
    pfad.rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .to_string()
}

/// `chats/*.json`. A session with a newer format version is skipped and reported; its
/// statements stay, but their origin is shown only by its ID.
fn lies_sitzungen(dir: &Path, d: &mut Daten) -> Result<()> {
    let eintraege = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io(dir)(e)),
    };
    let mut dateien = Vec::new();
    for e in eintraege {
        let e = e.map_err(io(dir))?;
        let name = e.file_name().to_string_lossy().into_owned();
        // Belongs one level up; never read under any path, even a copy that strayed in here.
        if name.ends_with(".json") && !name.eq_ignore_ascii_case("auth.json") {
            dateien.push((name, e.path()));
        }
    }
    dateien.sort();
    for (name, pfad) in dateien {
        let wo = format!("chats/{name}");
        let Some(bytes) = lies(&pfad, &wo, &mut d.warnungen)? else {
            continue;
        };
        let m = match serde_json::from_slice::<Value>(&bytes) {
            Ok(Value::Object(m)) => m,
            Ok(_) => {
                d.warnungen
                    .push(format!("{wo}: not a JSON object, skipped"));
                continue;
            }
            Err(e) => {
                d.warnungen.push(format!("{wo}: {e}, skipped"));
                continue;
            }
        };
        if let Err(e) = pruefe_version(m.get("version")) {
            d.warnungen.push(format!("{wo}: {e}, skipped"));
            continue;
        }
        let id = Some(text(&m, "id"))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| name.trim_end_matches(".json").to_string());
        let art = Some(text(&m, "kind"))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "teach".to_string());
        let s = Sitzung {
            id: id.clone(),
            titel: text(&m, "title"),
            art,
            erstellt: zeit_ms(m.get("createdAt")),
        };
        d.sitzungen.insert(id, s);
    }
    Ok(())
}

/// The node ID of a LearnHarness statement, the same on every run and device: a hash of its
/// LearnHarness ID, with the time part 0. A second import thus finds the waiting proposal or the
/// confirmed node instead of proposing it twice, and a chain can name a premise that an earlier
/// run proposed. The time stays out on purpose: LearnHarness may add or rewrite lines of a
/// statement later, and an ID that moved with them would propose a confirmed node again and cut
/// the chains pointing to it.
pub fn knoten_id(aussage: &Aussage) -> Id {
    let schluessel = format!("learnharness:{}", aussage.id);
    Id::from_parts(0, fnv1a_128(schluessel.as_bytes()))
}

/// FNV-1a with 128 bits: tiny and the same on every platform. Not collision resistant, which
/// does not matter here: a collision only means one proposal is skipped as already there.
pub(crate) fn fnv1a_128(bytes: &[u8]) -> u128 {
    const OFFSET: u128 = 0x6c62_272e_07bb_0142_62b8_2175_6295_c58d;
    const PRIME: u128 = 0x0000_0000_0100_0000_0000_0000_0000_013b;
    bytes
        .iter()
        .fold(OFFSET, |h, b| (h ^ u128::from(*b)).wrapping_mul(PRIME))
}

/// One line without runs of whitespace, for titles and link texts.
fn einzeilig(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The short name, or the beginning of the statement if there is none.
fn titel(a: &Aussage) -> String {
    let name = einzeilig(&a.name);
    if !name.is_empty() {
        return name;
    }
    let aussage = einzeilig(&a.aussage);
    if aussage.chars().count() <= TITEL_ZEICHEN {
        return aussage;
    }
    let mut t: String = aussage.chars().take(TITEL_ZEICHEN - 1).collect();
    t.push('…');
    t
}

fn yaml_liste(texte: impl IntoIterator<Item = String>) -> Yaml {
    Yaml::Sequence(texte.into_iter().map(Yaml::from).collect())
}

/// One proposal per statement, in the order of [`Daten::aussagen`]: the node file as it would
/// lie in `knoten/` (`art: aussage`, the chains concluding it as `folgt_aus`, the origin as
/// `quellen`). Paths are relative to the vault. Pure, no file access.
pub fn vorschlaege(d: &Daten) -> Vec<Objekt> {
    let ids: BTreeMap<&str, Id> = d
        .aussagen
        .iter()
        .map(|a| (a.id.as_str(), knoten_id(a)))
        .collect();
    let titel_von: BTreeMap<&str, String> = d
        .aussagen
        .iter()
        .map(|a| (a.id.as_str(), titel(a)))
        .collect();
    let mut begruendungen: BTreeMap<&str, Vec<&Kette>> = BTreeMap::new();
    for k in &d.ketten {
        begruendungen.entry(&k.schluss).or_default().push(k);
    }
    d.aussagen
        .iter()
        .map(|a| {
            let id = ids[a.id.as_str()];
            let titel = &titel_von[a.id.as_str()];
            let mut doc = Document::new(id, "knoten", titel);
            doc.set("art", "aussage");
            let aussage = if a.aussage.is_empty() {
                &a.name
            } else {
                &a.aussage
            };
            doc.set("aussage", aussage.as_str());
            if !a.aliase.is_empty() {
                doc.set("aliase", yaml_liste(a.aliase.iter().cloned()));
            }
            let ketten = begruendungen
                .get(a.id.as_str())
                .cloned()
                .unwrap_or_default();
            let mut mengen: Vec<Vec<String>> = ketten
                .iter()
                .map(|k| {
                    let mut m: Vec<String> = k
                        .praemissen
                        .iter()
                        .map(|p| ids[p.as_str()].to_string())
                        .collect();
                    m.sort();
                    m
                })
                .collect();
            mengen.sort();
            if !mengen.is_empty() {
                doc.set(
                    "folgt_aus",
                    Yaml::Sequence(mengen.into_iter().map(yaml_liste).collect()),
                );
            }
            if !a.herkunft.is_empty() {
                let quellen = a.herkunft.iter().map(|h| {
                    Quelle::LearnHarness {
                        sitzung: h.sitzung.clone(),
                        nachricht: h.nachricht.clone(),
                    }
                    .to_string()
                });
                doc.set("quellen", yaml_liste(quellen));
            }
            doc.body = text_vorschlag(a, &ketten, d, &ids, &titel_von);
            let path = Path::new(ZIEL).join(slug::file_name(&id, titel));
            Objekt { path, doc }
        })
        .collect()
}

/// The text of a proposal: origin with session titles and justifications as links, each with
/// where it was explained, because the frontmatter only holds IDs, which say nothing when
/// deciding. A chain's origin has no field of its own in a node, so it lives only here.
fn text_vorschlag(
    a: &Aussage,
    ketten: &[&Kette],
    d: &Daten,
    ids: &BTreeMap<&str, Id>,
    titel_von: &BTreeMap<&str, String>,
) -> String {
    let mut t = format!("Vorschlag aus LearnHarness (Aussage `{}`).\n", a.id);
    if !a.herkunft.is_empty() {
        t.push_str("\nHerkunft:\n");
        for zeile in herkunft_texte(&a.herkunft, d) {
            t.push_str(&format!("- {zeile}\n"));
        }
    }
    if !ketten.is_empty() {
        t.push_str("\nFolgt aus:\n");
        for k in ketten {
            let teile: Vec<String> = k
                .praemissen
                .iter()
                .map(|p| {
                    let name = titel_von[p.as_str()].replace(['[', ']', '|'], "");
                    format!("[[{}|{name}]]", ids[p.as_str()])
                })
                .collect();
            let mut zeile = teile.join(" und ");
            if !k.herkunft.is_empty() {
                zeile.push_str(" – ");
                zeile.push_str(&herkunft_texte(&k.herkunft, d).join("; "));
            }
            t.push_str(&format!("- {zeile}\n"));
        }
    }
    t
}

/// One text per session: several messages of one session say the same here (`quellen` keeps
/// them all).
fn herkunft_texte(herkunft: &[Herkunft], d: &Daten) -> Vec<String> {
    let mut gesehen = BTreeSet::new();
    herkunft
        .iter()
        .filter(|h| gesehen.insert(&h.sitzung))
        .map(|h| herkunft_text(&h.sitzung, d))
        .collect()
}

fn herkunft_text(id: &str, d: &Daten) -> String {
    if let Some(s) = d.sitzungen.get(id) {
        let art = match s.art.as_str() {
            "teach" => "Lehren",
            "practice" => "Üben",
            andere => andere,
        };
        let titel = einzeilig(&s.titel);
        let titel = if titel.is_empty() {
            format!("`{id}`")
        } else {
            format!("„{titel}“")
        };
        match s.erstellt.and_then(datum) {
            Some(tag) => format!("Sitzung {titel} ({art}, {tag})"),
            None => format!("Sitzung {titel} ({art})"),
        }
    } else if let Some(datei) = d.notizen.get(id).filter(|n| !n.is_empty()) {
        format!("Notizen aus `{datei}`")
    } else {
        format!("`{id}` (in LearnHarness nicht gefunden)")
    }
}

/// Calendar day in UTC, written as in the docs (`28. 10. 2026`). UTC keeps the text the same on
/// every device; a session just after midnight may show the day before.
fn datum(ms: u64) -> Option<String> {
    let t = DateTime::<Utc>::from_timestamp_millis(i64::try_from(ms).ok()?)?;
    Some(t.format("%-d. %-m. %Y").to_string())
}

/// What an import did.
#[derive(Debug, Clone, Default)]
pub struct Bericht {
    pub aussagen: usize,
    pub ketten: usize,
    pub vereinfacht: usize,
    pub sitzungen: usize,
    /// New proposals, foundations first: ID and path relative to the vault (with `/`).
    pub geschrieben: Vec<(Id, String)>,
    /// Statements whose node is already in `knoten/` or `eingang/`.
    pub vorhanden: usize,
    /// Chains of such statements that their node does not have yet.
    pub neue_ketten: Vec<NeueKette>,
    /// New statements left for a later run because of `max`.
    pub zurueckgestellt: usize,
    pub warnungen: Vec<String>,
}

/// A chain whose conclusion is already in the vault, but whose node lacks this premise set in
/// `folgt_aus`. Reported, not written: the node may be confirmed and edited by now, and the
/// import never changes an existing file.
#[derive(Debug, Clone, PartialEq)]
pub struct NeueKette {
    /// Node of the conclusion, with its title.
    pub knoten: (Id, String),
    /// Premises sorted by ID, with their titles.
    pub praemissen: Vec<(Id, String)>,
}

/// Reads `ordner` and writes a proposal to `eingang/knoten/` for every statement that is new to
/// the vault. Foundations come first (depth as in the brain), so with `max` the premises are
/// proposed before what follows from them. If reading fails, nothing is written.
pub fn importieren(vault: &Vault, ordner: &Path, max: Option<usize>) -> Result<Bericht> {
    let d = lesen(ordner)?;
    let mut vorschlaege = vorschlaege(&d);
    let g = Gehirn::aus_objekten(&vorschlaege, &[]);
    // Stable sort: within one depth the order of `nodes.jsonl` stays.
    vorschlaege.sort_by_key(|o| o.id().and_then(|id| g.tiefe.get(&id).copied()));
    let titel: BTreeMap<Id, String> = vorschlaege
        .iter()
        .filter_map(|o| Some((o.id()?, o.titel().to_string())))
        .collect();
    let benannt = |id: Id| (id, titel.get(&id).cloned().unwrap_or_default());
    let mut vorhanden = vorhandene(vault)?;
    let mut b = Bericht {
        aussagen: d.aussagen.len(),
        ketten: d.ketten.len(),
        vereinfacht: d.vereinfacht,
        sitzungen: d.sitzungen.len(),
        ..Bericht::default()
    };
    for o in vorschlaege {
        let Some(id) = o.id() else { continue };
        match vorhanden.get(&id) {
            Some(alt) => {
                b.vorhanden += 1;
                // A file with broken frontmatter: better no report than a false one.
                let Some(alt) = alt else { continue };
                for menge in praemissen_mengen(&o.doc) {
                    if !alt.contains(&menge) {
                        b.neue_ketten.push(NeueKette {
                            knoten: benannt(id),
                            praemissen: menge.into_iter().map(benannt).collect(),
                        });
                    }
                }
            }
            None if max.is_some_and(|m| b.geschrieben.len() >= m) => b.zurueckgestellt += 1,
            None => {
                frontmatter::write(&vault.root().join(&o.path), &o.doc)?;
                vorhanden.insert(id, None);
                let pfad = o.path.to_string_lossy().replace('\\', "/");
                b.geschrieben.push((id, pfad));
            }
        }
    }
    b.warnungen = d.warnungen;
    Ok(b)
}

/// Premise sets of an existing node, `None` if its frontmatter could not be read.
type Mengen = Option<BTreeSet<Vec<Id>>>;

/// Every Markdown file in `knoten/` and `eingang/` (subfolders included) by ID, from the
/// frontmatter or, if that is broken, from the file name. So a confirmed proposal (moved to
/// `knoten/`) or an archived one is never proposed again; a deleted one is.
fn vorhandene(vault: &Vault) -> Result<BTreeMap<Id, Mengen>> {
    let mut out = BTreeMap::new();
    for ordner in ["knoten", "eingang"] {
        sammle(&vault.path(ordner), &mut out)?;
    }
    Ok(out)
}

fn sammle(dir: &Path, out: &mut BTreeMap<Id, Mengen>) -> Result<()> {
    let eintraege = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io(dir)(e)),
    };
    for e in eintraege {
        let e = e.map_err(io(dir))?;
        let pfad = e.path();
        let typ = e.file_type().map_err(io(&pfad))?;
        let name = e.file_name().to_string_lossy().into_owned();
        if typ.is_dir() {
            sammle(&pfad, out)?;
        } else if typ.is_file() && name.ends_with(".md") {
            let gelesen = frontmatter::read(&pfad)
                .ok()
                .and_then(|doc| Some((doc.id()?, praemissen_mengen(&doc))));
            match gelesen {
                Some((id, mengen)) => {
                    if let Some(alt) = out.entry(id).or_insert_with(|| Some(BTreeSet::new())) {
                        alt.extend(mengen);
                    }
                }
                None => {
                    if let Some(id) = name.get(..26).and_then(|s| s.parse().ok()) {
                        out.insert(id, None);
                    }
                }
            }
        }
    }
    Ok(())
}

/// The premise sets in `folgt_aus` of a node file, each sorted. Lenient, because it only serves
/// to compare: a flat list counts as one set (as in the brain), entries that are no IDs drop out.
fn praemissen_mengen(doc: &Document) -> BTreeSet<Vec<Id>> {
    fn ids<'a>(items: impl Iterator<Item = &'a Yaml>) -> Vec<Id> {
        let mut v: Vec<Id> = items
            .filter_map(|y| y.as_str()?.trim().parse().ok())
            .collect();
        v.sort();
        v.dedup();
        v
    }
    let mut out = BTreeSet::new();
    if let Some(Yaml::Sequence(items)) = doc.meta.get("folgt_aus") {
        out.extend(
            items
                .iter()
                .filter_map(Yaml::as_sequence)
                .map(|m| ids(m.iter())),
        );
        let lose = ids(items.iter().filter(|y| !y.is_sequence()));
        if !lose.is_empty() {
            out.insert(lose);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const T0: u64 = 1_700_000_000_000;

    fn jsonl(werte: &[Value]) -> String {
        werte.iter().map(|v| format!("{v}\n")).collect()
    }

    /// A data folder with these lines in `nodes.jsonl` and `chains.jsonl`.
    fn daten(nodes: &[Value], chains: &[Value]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let g = dir.path().join("graph");
        std::fs::create_dir_all(&g).unwrap();
        std::fs::write(g.join("nodes.jsonl"), jsonl(nodes)).unwrap();
        std::fs::write(g.join("chains.jsonl"), jsonl(chains)).unwrap();
        dir
    }

    fn node(id: &str) -> Value {
        json!({"id": id, "name": id.to_uppercase(), "statement": format!("Satz {id}"),
               "aliases": [], "createdAt": T0, "provenance": []})
    }

    fn chain(praemissen: &[&str], schluss: &str) -> Value {
        json!({"id": format!("arg_{schluss}_{}", praemissen.join("")), "premises": praemissen,
               "conclusion": schluss, "createdAt": T0, "provenance": []})
    }

    fn herkunft(sitzung: &str, nachricht: Option<&str>) -> Herkunft {
        Herkunft {
            sitzung: sitzung.into(),
            nachricht: nachricht.map(str::to_string),
        }
    }

    fn ketten(d: &Daten) -> Vec<String> {
        d.ketten
            .iter()
            .map(|k| format!("{}=>{}", k.praemissen.join(","), k.schluss))
            .collect()
    }

    #[test]
    fn lines_of_one_statement_are_merged() {
        let dir = daten(
            &[
                json!({"id": "n_a", "name": "Bloch", "statement": "S1", "aliases": ["A1"],
                       "createdAt": T0 + 5, "provenance": [{"chatId": "c1", "messageId": "m1"}]}),
                node("n_b"),
                json!({"id": "n_a", "name": "Anders", "statement": "S2",
                       "aliases": ["A1", "S1", "A2", ""], "createdAt": T0,
                       "provenance": [{"chatId": "c1", "messageId": "m1"},
                                      {"chatId": "c2", "messageId": ""}]}),
            ],
            &[],
        );
        let d = lesen(dir.path()).unwrap();
        assert!(d.warnungen.is_empty(), "{:?}", d.warnungen);
        let ids: Vec<&str> = d.aussagen.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, ["n_a", "n_b"]);
        let a = &d.aussagen[0];
        assert_eq!((a.name.as_str(), a.aussage.as_str()), ("Bloch", "S1"));
        assert_eq!(a.aliase, ["A1", "S2", "A2"]);
        // As name and statement, the time of the first line counts (spec 4.2).
        assert_eq!(a.erstellt, Some(T0 + 5));
        assert_eq!(
            a.herkunft,
            [herkunft("c1", Some("m1")), herkunft("c2", None)]
        );
    }

    #[test]
    fn an_empty_first_line_is_filled_by_a_later_one() {
        let dir = daten(
            &[
                json!({"id": "n_a", "aliases": ["S"]}),
                json!({"id": "n_a", "name": "N", "statement": "S",
                       "createdAt": "2023-11-14T22:13:20Z"}),
            ],
            &[],
        );
        let d = lesen(dir.path()).unwrap();
        let a = &d.aussagen[0];
        assert_eq!((a.name.as_str(), a.aussage.as_str()), ("N", "S"));
        assert!(a.aliase.is_empty(), "{:?}", a.aliase);
        assert_eq!(a.erstellt, Some(T0));
    }

    #[test]
    fn broken_lines_are_skipped_and_reported() {
        let dir = daten(&[], &[]);
        let mut text = b"\xEF\xBB\xBFkein json\n[1]\n{\"name\":\"ohne id\"}\n".to_vec();
        text.extend_from_slice(b"{\"id\":\"n_x\",\"statement\":\"\xFF\"}\n\n");
        text.extend_from_slice(jsonl(&[json!({"id": "n_leer", "statement": " "})]).as_bytes());
        text.extend_from_slice(jsonl(&[node("n_a")]).as_bytes());
        text.extend_from_slice(b"{\"id\":\"n_b\",\"statement\":\"abgebroch");
        std::fs::write(dir.path().join("graph/nodes.jsonl"), text).unwrap();
        let d = lesen(dir.path()).unwrap();
        let ids: Vec<&str> = d.aussagen.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, ["n_a"]);
        let w = &d.warnungen;
        assert_eq!(w.len(), 6, "{w:?}");
        for zeile in [1, 2, 3, 4, 8] {
            let anfang = format!("graph/nodes.jsonl line {zeile}:");
            assert!(w.iter().any(|x| x.starts_with(&anfang)), "{w:?}");
        }
        assert!(w.iter().any(|x| x.contains("n_leer has no text")), "{w:?}");
    }

    #[test]
    fn chains_are_merged_and_bad_ones_skipped() {
        let mut erste = chain(&["n_a", "n_b", "n_a"], "n_x");
        erste["provenance"] = json!([{"chatId": "c1", "messageId": "m"}]);
        let mut doppelt = chain(&["n_b", "n_a"], "n_x");
        doppelt["provenance"] = json!([{"chatId": "c2", "messageId": "m"}]);
        doppelt["id"] = json!("arg_zweite");
        let mut als_text = chain(&[], "n_c");
        als_text["premises"] = json!("[\"n_a\"]");
        let dir = daten(
            &[node("n_a"), node("n_b"), node("n_c"), node("n_x")],
            &[
                erste,
                doppelt,
                als_text,
                chain(&[], "n_x"),
                chain(&["n_a", "n_x"], "n_x"),
                chain(&["n_a", "n_fehlt"], "n_x"),
                chain(&["n_a"], ""),
                json!({"premises": [1], "conclusion": "n_x"}),
            ],
        );
        let d = lesen(dir.path()).unwrap();
        assert_eq!(ketten(&d), ["n_a,n_b=>n_x", "n_a=>n_c"]);
        assert_eq!(
            d.ketten[0].herkunft,
            [herkunft("c1", Some("m")), herkunft("c2", Some("m"))]
        );
        let w = &d.warnungen;
        assert_eq!(w.len(), 5, "{w:?}");
        assert!(w[0].ends_with("empty premise, skipped"), "{w:?}");
        assert!(w[1].contains("concludes one of its own premises"), "{w:?}");
        assert!(w[2].contains("unknown statement n_fehlt"), "{w:?}");
        assert!(w[3].contains("no conclusion"), "{w:?}");
        assert!(w[4].contains("not a list of ids"), "{w:?}");
    }

    #[test]
    fn chains_that_follow_from_others_are_dropped() {
        let nodes: Vec<Value> = ["a", "b", "c", "d", "e", "m", "n", "w", "x", "y", "z"]
            .into_iter()
            .map(node)
            .collect();
        let dir = daten(
            &nodes,
            &[
                // Spec example: [a,b] => x and [x,c] => y make [a,b,c] => y superfluous.
                chain(&["a", "b", "c"], "y"),
                chain(&["a", "b"], "x"),
                chain(&["x", "c"], "y"),
                // An independent justification stays, a weaker version of it goes.
                chain(&["d"], "y"),
                chain(&["a", "b", "c", "d"], "y"),
                // Proper subset of the premises.
                chain(&["a", "e"], "z"),
                chain(&["a"], "z"),
                // m and n follow from each other: of [m] => w and [n] => w the first stays.
                chain(&["m"], "n"),
                chain(&["n"], "m"),
                chain(&["m"], "w"),
                chain(&["n"], "w"),
            ],
        );
        let d = lesen(dir.path()).unwrap();
        assert_eq!(
            ketten(&d),
            ["a,b=>x", "c,x=>y", "d=>y", "a=>z", "m=>n", "n=>m", "m=>w"]
        );
        assert_eq!(d.vereinfacht, 4);
    }

    #[test]
    fn a_newer_graph_format_is_refused() {
        let dir = daten(&[node("n_a")], &[]);
        let format = dir.path().join("graph/format.json");
        for (inhalt, ok) in [
            ("{\"version\":1}", true),
            ("{}", true),
            ("{\"version\":2}", false),
            ("{\"version\":\"1\"}", false),
            ("kaputt", false),
        ] {
            std::fs::write(&format, inhalt).unwrap();
            match lesen(dir.path()) {
                Ok(d) => assert!(ok && d.aussagen.len() == 1, "{inhalt}"),
                Err(e) => {
                    assert!(!ok, "{inhalt}: {e}");
                    assert!(matches!(e, Error::ForeignData(_)), "{e}");
                    assert!(e.to_string().contains("graph/format.json"), "{e}");
                }
            }
        }
    }

    #[test]
    fn sessions_are_read_and_newer_ones_skipped() {
        let dir = daten(&[], &[]);
        let chats = dir.path().join("chats");
        std::fs::create_dir_all(chats.join("ordner.json")).unwrap();
        let schreibe = |name: &str, v: Value| {
            std::fs::write(chats.join(name), v.to_string()).unwrap();
        };
        schreibe(
            "chat_1.json",
            json!({"id": "chat_1", "title": "Bloch", "createdAt": T0, "messages": [{"id": "m"}]}),
        );
        schreibe(
            "chat_2.json",
            json!({"title": "Üben", "kind": "practice", "version": 1}),
        );
        schreibe("chat_3.json", json!({"id": "chat_3", "version": 2}));
        std::fs::write(chats.join("chat_4.json"), "[]").unwrap();
        std::fs::write(chats.join("notiz.txt"), "x").unwrap();
        let d = lesen(dir.path()).unwrap();
        assert_eq!(d.sitzungen.keys().collect::<Vec<_>>(), ["chat_1", "chat_2"]);
        let s1 = &d.sitzungen["chat_1"];
        assert_eq!((s1.titel.as_str(), s1.art.as_str()), ("Bloch", "teach"));
        assert_eq!(s1.erstellt, Some(T0));
        assert_eq!(d.sitzungen["chat_2"].art, "practice");
        let w = &d.warnungen;
        assert_eq!(w.len(), 3, "{w:?}");
        assert!(
            w[0].starts_with("chats/chat_3.json: format version 2 is newer"),
            "{w:?}"
        );
        assert!(
            w[1].starts_with("chats/chat_4.json: not a JSON object"),
            "{w:?}"
        );
        assert!(
            w[2].starts_with("chats/ordner.json: not a regular file"),
            "{w:?}"
        );
    }

    #[test]
    fn the_folder_above_data_works_and_others_are_refused() {
        let oben = tempfile::tempdir().unwrap();
        let data = oben.path().join("data");
        std::fs::create_dir_all(data.join("graph")).unwrap();
        std::fs::write(data.join("graph/nodes.jsonl"), jsonl(&[node("n_a")])).unwrap();
        // The API key lives here. A folder in its place would turn any attempt to read it
        // into a warning; a stray copy in `chats/` must not be read as a session either.
        std::fs::create_dir_all(oben.path().join("auth.json")).unwrap();
        std::fs::create_dir_all(data.join("chats")).unwrap();
        std::fs::write(data.join("chats/auth.json"), "{\"title\":\"geheim\"}").unwrap();
        for ordner in [oben.path(), data.as_path()] {
            let d = lesen(ordner).unwrap();
            assert_eq!(d.aussagen.len(), 1);
            assert!(d.sitzungen.is_empty(), "{:?}", d.sitzungen);
            assert!(d.warnungen.is_empty(), "{:?}", d.warnungen);
        }
        let leer = tempfile::tempdir().unwrap();
        let e = lesen(leer.path()).unwrap_err();
        assert!(
            e.to_string().contains("not a LearnHarness data folder"),
            "{e}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_links_are_not_followed() {
        let oben = tempfile::tempdir().unwrap();
        let data = oben.path().join("data");
        std::fs::create_dir_all(data.join("chats")).unwrap();
        std::fs::create_dir_all(data.join("graph")).unwrap();
        std::fs::write(oben.path().join("auth.json"), "{\"title\":\"geheim\"}").unwrap();
        std::fs::write(oben.path().join("n.jsonl"), jsonl(&[node("n_a")])).unwrap();
        let link = std::os::unix::fs::symlink;
        link("../../auth.json", data.join("chats/chat_1.json")).unwrap();
        link("../../n.jsonl", data.join("graph/nodes.jsonl")).unwrap();
        let d = lesen(&data).unwrap();
        assert!(d.sitzungen.is_empty() && d.aussagen.is_empty());
        assert_eq!(d.warnungen.len(), 2, "{:?}", d.warnungen);

        // Links in place of the folders themselves: `chats -> ..` would reach `auth.json`.
        let data2 = oben.path().join("data2");
        std::fs::create_dir_all(oben.path().join("g")).unwrap();
        std::fs::write(oben.path().join("g/nodes.jsonl"), jsonl(&[node("n_a")])).unwrap();
        std::fs::create_dir_all(&data2).unwrap();
        link("..", data2.join("chats")).unwrap();
        link("../g", data2.join("graph")).unwrap();
        let d = lesen(&data2).unwrap();
        assert!(d.sitzungen.is_empty() && d.aussagen.is_empty());
        assert_eq!(
            d.warnungen,
            [
                "graph/: not a real folder, skipped",
                "chats/: not a real folder, skipped"
            ]
        );
    }

    #[test]
    fn provenance_and_times_in_odd_forms() {
        let dir = daten(
            &[
                json!({"id": "n_a", "statement": "S", "createdAt": 1.7e12,
                       "provenance": "[{\"chatId\":\"c1\",\"messageId\":\"m1\"}]"}),
                json!({"id": "n_b", "statement": "S", "createdAt": -5,
                       "provenance": [{"chatId": "c 1"}, {"chatId": "c2", "messageId": "a#b"},
                                      {"messageId": "m"}, {"chatId": "c3", "messageId": null}]}),
                json!({"id": "n_c", "statement": "S", "createdAt": "bald", "provenance": 7}),
            ],
            &[],
        );
        let d = lesen(dir.path()).unwrap();
        assert_eq!(d.aussagen[0].herkunft, [herkunft("c1", Some("m1"))]);
        assert_eq!(d.aussagen[0].erstellt, Some(T0));
        assert_eq!(d.aussagen[1].herkunft, [herkunft("c3", None)]);
        assert_eq!(d.aussagen[1].erstellt, None);
        assert_eq!(d.aussagen[2].erstellt, None);
        assert_eq!(d.warnungen.len(), 4, "{:?}", d.warnungen);
        assert!(d.warnungen[3].contains("provenance is not a list"));
        assert_eq!(zeit_ms(Some(&json!(1u64 << 48))), None);
        assert_eq!(zeit_ms(Some(&json!("1700000000000"))), Some(T0));
    }

    #[test]
    fn node_ids_depend_only_on_the_learnharness_id() {
        let a = |id: &str, erstellt| Aussage {
            id: id.into(),
            name: String::new(),
            aussage: "S".into(),
            aliase: Vec::new(),
            erstellt,
            herkunft: Vec::new(),
        };
        let x = knoten_id(&a("n_a", Some(T0)));
        assert_eq!(x, knoten_id(&a("n_a", Some(T0))));
        assert_eq!(x, knoten_id(&a("n_a", Some(T0 - 1))));
        assert_eq!(x, knoten_id(&a("n_a", None)));
        assert_ne!(x, knoten_id(&a("n_b", Some(T0))));
        assert!(x.to_string().starts_with("0000000000"), "{x}");
        // Pinned: a changed derivation would propose every statement a second time.
        assert_eq!(fnv1a_128(b""), 0x6c62_272e_07bb_0142_62b8_2175_6295_c58d);
        assert_eq!(
            x.to_string(),
            Id::from_parts(0, fnv1a_128(b"learnharness:n_a")).to_string()
        );
        assert_eq!(x.to_string(), "0000000000PJT7F180HBBRTCBK");
    }

    #[test]
    fn proposals_are_nodes_the_brain_can_read() {
        let dir = daten(
            &[
                json!({"id": "n_a", "name": "Gitter", "statement": "Ein Gitter ist periodisch.",
                       "createdAt": T0, "provenance": [{"chatId": "chat_1", "messageId": "m1"},
                                                       {"chatId": "chat_1", "messageId": "m2"},
                                                       {"chatId": "src_1", "messageId": ""}]}),
                json!({"id": "n_b", "name": "Bloch [k|n]", "statement": "Bloch-Wellen.",
                       "createdAt": T0 + 1}),
                json!({"id": "n_c", "name": "", "statement": "x".repeat(100), "aliases": ["Kurz"],
                       "createdAt": T0 + 2, "provenance": [{"chatId": "chat_weg"}]}),
            ],
            &[
                chain(&["n_a", "n_b"], "n_c"),
                json!({"premises": ["n_b"], "conclusion": "n_c",
                       "provenance": [{"chatId": "chat_1", "messageId": "m3"},
                                      {"chatId": "chat_1", "messageId": "m4"},
                                      {"chatId": "chat_weg", "messageId": ""}]}),
                chain(&["n_a"], "n_b"),
            ],
        );
        std::fs::create_dir_all(dir.path().join("chats")).unwrap();
        std::fs::write(
            dir.path().join("chats/chat_1.json"),
            json!({"id": "chat_1", "title": "Festkörper\n1", "createdAt": T0}).to_string(),
        )
        .unwrap();
        std::fs::write(
            dir.path().join("graph/sources.json"),
            json!({"src_1": {"id": "src_1", "filePath": "C:\\Users\\x\\skript.md"}}).to_string(),
        )
        .unwrap();
        let d = lesen(dir.path()).unwrap();
        assert!(d.warnungen.is_empty(), "{:?}", d.warnungen);
        assert_eq!(ketten(&d), ["n_b=>n_c", "n_a=>n_b"]);
        let v = vorschlaege(&d);
        let id = |i: usize| v[i].id().unwrap();
        assert_eq!(id(0), knoten_id(&d.aussagen[0]));

        let doc = &v[0].doc;
        assert_eq!(doc.get_str("typ"), Some("knoten"));
        assert_eq!(doc.get_str("art"), Some("aussage"));
        assert_eq!(doc.get_str("titel"), Some("Gitter"));
        assert_eq!(doc.get_str("aussage"), Some("Ein Gitter ist periodisch."));
        assert!(doc.meta.get("folgt_aus").is_none() && doc.meta.get("aliase").is_none());
        assert_eq!(
            v[0].path,
            Path::new(ZIEL).join(format!("{}-gitter.md", id(0)))
        );
        assert!(doc.body.contains("Aussage `n_a`"), "{}", doc.body);
        let herkunft = "Herkunft:\n- Sitzung „Festkörper 1“ (Lehren, 14. 11. 2023)\n\
                        - Notizen aus `skript.md`\n";
        assert!(doc.body.contains(herkunft), "{}", doc.body);

        let c = &v[2].doc;
        let titel = c.get_str("titel").unwrap();
        assert_eq!(titel.chars().count(), 80);
        assert!(titel.ends_with('…'));
        let link = format!(
            "Folgt aus:\n- [[{}|Bloch kn]] – Sitzung „Festkörper 1“ (Lehren, 14. 11. 2023); \
             `chat_weg` (in LearnHarness nicht gefunden)\n",
            id(1)
        );
        assert!(c.body.contains(&link), "{}", c.body);
        assert!(
            c.body
                .contains("`chat_weg` (in LearnHarness nicht gefunden)"),
            "{}",
            c.body
        );

        let g = Gehirn::aus_objekten(&v, &[]);
        assert!(g.warnungen.is_empty(), "{:?}", g.warnungen);
        assert_eq!(g.knoten[&id(2)].folgt_aus, vec![vec![id(1)]]);
        assert_eq!(g.knoten[&id(2)].art.as_deref(), Some("aussage"));
        assert_eq!(g.tiefe[&id(2)], 2);
        let lh = |s: &str, n: Option<&str>| Quelle::LearnHarness {
            sitzung: s.into(),
            nachricht: n.map(str::to_string),
        };
        assert_eq!(
            g.knoten[&id(0)].quellen,
            [
                lh("chat_1", Some("m1")),
                lh("chat_1", Some("m2")),
                lh("src_1", None)
            ]
        );
        // The proposal survives the trip through a file unchanged.
        let text = c.render();
        assert_eq!(frontmatter::parse(&text).unwrap(), *c);
        assert!(text.contains("aliase:\n- Kurz\n"), "{text}");
    }
}
