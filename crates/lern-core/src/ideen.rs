//! Ideas for the platform in one file, `ideen.md` at the vault root (see `docs/FORMAT.md`,
//! "Ideen"). Small on purpose: the user, the lead and any AI over MCP read the same list, and
//! it syncs like every other vault file.
//!
//! Each idea is a level-2 heading `## <titel> {#<id>}`, then lines `status:`, `prio:`,
//! `quelle:`, then free text up to the next idea. Reading is tolerant: a broken heading is
//! reported and skipped, never fatal. Writing changes only the section of one idea (or
//! appends one); every other byte stays, and the file is written atomically.

pub mod dashboard;

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::atomic::{write_atomic, write_atomic_new};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::{slug, Id, Vault};

/// File name at the vault root.
pub const DATEI: &str = "ideen.md";
/// Allowed values of `status` when writing. Reading keeps any word.
pub const STATUS: &[&str] = &[
    "vorschlag",
    "offen",
    "geplant",
    "in-arbeit",
    "erledigt",
    "verworfen",
];
/// Status of an idea without a `status` line.
pub const STATUS_STANDARD: &str = "offen";
/// Status of an idea an AI proposed and nobody has looked at yet.
pub const STATUS_VORSCHLAG: &str = "vorschlag";
/// Allowed values of `prio` when writing.
pub const PRIO: &[&str] = &["hoch", "mittel", "niedrig"];
/// Statuses of ideas that are still to do. An unknown status is not among them.
pub const AKTIV: &[&str] = &["vorschlag", "offen", "geplant", "in-arbeit"];

const ID_MAX: usize = 40;
const TITEL_MAX: usize = 200;
const QUELLE_MAX: usize = 100;
pub const TEXT_MAX: usize = 16 * 1024;
/// Keys of the lines directly under the heading.
const FELDER: &[&str] = &["status", "prio", "quelle"];
/// Reported for a code block still open at the end of the file: it would swallow every idea
/// appended after it.
const ZAUN_OFFEN: &str = "code block is not closed";
/// How often a write is planned anew when someone else changed the file meanwhile.
const VERSUCHE: usize = 5;

/// Serializes "read, change, write" within this process. Parallel tool calls would otherwise
/// each start from the same file, and the rename of one would drop the idea of the other.
static SCHREIBEN: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Idee.ts", rename = "Idee"))]
pub struct Idee {
    pub id: String,
    pub titel: String,
    /// As written (lowercase); `offen` when missing.
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prio: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quelle: Option<String>,
    /// Free text under the fields, without leading and trailing blank lines.
    pub text: String,
    /// Line of the heading, 1-based, counting the frontmatter.
    pub zeile: usize,
}

/// A part of the file that is not a readable idea.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "IdeeKaputt.ts", rename = "IdeeKaputt")
)]
pub struct Kaputt {
    pub zeile: usize,
    pub grund: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Ideen.ts", rename = "Ideen"))]
pub struct Ideen {
    /// False if the file does not exist yet.
    pub vorhanden: bool,
    pub ideen: Vec<Idee>,
    pub kaputt: Vec<Kaputt>,
    /// [`STATUS`], so a UI offers exactly what writing accepts.
    pub status_werte: Vec<String>,
    /// [`PRIO`].
    pub prio_werte: Vec<String>,
    /// [`AKTIV`].
    pub aktiv_werte: Vec<String>,
}

impl Default for Ideen {
    fn default() -> Self {
        let werte = |w: &[&str]| w.iter().map(|s| s.to_string()).collect();
        Ideen {
            vorhanden: false,
            ideen: Vec::new(),
            kaputt: Vec::new(),
            status_werte: werte(STATUS),
            prio_werte: werte(PRIO),
            aktiv_werte: werte(AKTIV),
        }
    }
}

/// What to set. `None` keeps the current value of an existing idea; for a new one `titel` is
/// required, `status` defaults to `offen`. An empty `prio`, `quelle` or `text` removes it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "IdeeSetzen.ts", rename = "IdeeSetzen")
)]
pub struct IdeeSetzen {
    /// `a-z`, `0-9` and single `-`, at most 40 characters. Without it, a new idea gets one
    /// from its title.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prio: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quelle: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "IdeeGesetzt.ts", rename = "IdeeGesetzt")
)]
pub struct Gesetzt {
    pub idee: Idee,
    /// True if the idea was added, false if an existing one was changed.
    pub neu: bool,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// A valid idea id: `a-z`, `0-9` and single `-`, not at the ends, at most 40 characters.
pub fn gueltige_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= ID_MAX
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !id.starts_with('-')
        && !id.ends_with('-')
        && !id.contains("--")
}

/// One line of the file with its ending removed.
fn ohne_ende(line: &str) -> &str {
    line.trim_end_matches(['\n', '\r'])
}

/// Where things are in the file: lines (with their endings), the first line after the
/// frontmatter, and the line range of each section (`## ` heading up to the next one).
struct Aufbau {
    lines: Vec<String>,
    abschnitte: Vec<(usize, usize)>,
    kaputt: Vec<Kaputt>,
}

fn aufbau(text: &str) -> Aufbau {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let lines: Vec<String> = text.split_inclusive('\n').map(str::to_string).collect();
    let mut kaputt = Vec::new();
    let mut start = 0;
    if lines.first().map(|l| ohne_ende(l).trim_end()) == Some("---") {
        match lines
            .iter()
            .skip(1)
            .position(|l| ohne_ende(l).trim_end() == "---")
        {
            Some(i) => {
                start = i + 2;
                match frontmatter::parse(text) {
                    Ok(doc) if doc.get_str("typ").is_some_and(|t| t != "ideen") => {
                        kaputt.push(Kaputt {
                            zeile: 1,
                            grund: format!(
                                "typ is `{}`, expected `ideen`",
                                doc.get_str("typ").unwrap_or_default()
                            ),
                        })
                    }
                    Ok(_) => {}
                    Err(e) => kaputt.push(Kaputt {
                        zeile: 1,
                        grund: format!("frontmatter: {e}"),
                    }),
                }
            }
            None => kaputt.push(Kaputt {
                zeile: 1,
                grund: "frontmatter is not closed with `---`".into(),
            }),
        }
    }

    let mut koepfe = Vec::new();
    // The open code fence: its character, length and line.
    let mut offen: Option<(char, usize, usize)> = None;
    for (i, line) in lines.iter().enumerate().skip(start) {
        let l = ohne_ende(line);
        let t = l.trim_start();
        let z = zaun(t);
        match (offen, z) {
            // Inside a code block a `## ` line is text, not an idea.
            (Some((c, n, _)), Some((c2, n2)))
                if c == c2 && n2 >= n && t[n2..].trim().is_empty() =>
            {
                offen = None
            }
            (Some(_), _) => {}
            (None, Some((c, n))) => offen = Some((c, n, i + 1)),
            (None, None) => {
                if l.starts_with("## ") || l == "##" {
                    koepfe.push(i);
                }
            }
        }
    }
    if let Some((_, _, zeile)) = offen {
        kaputt.push(Kaputt {
            zeile,
            grund: ZAUN_OFFEN.into(),
        });
    }
    let abschnitte = koepfe
        .iter()
        .enumerate()
        .map(|(n, &s)| (s, koepfe.get(n + 1).copied().unwrap_or(lines.len())))
        .collect();
    Aufbau {
        lines,
        abschnitte,
        kaputt,
    }
}

/// A code fence at the start of `t` (three or more backticks or tildes): character and length.
fn zaun(t: &str) -> Option<(char, usize)> {
    let c = t.chars().next().filter(|c| *c == '`' || *c == '~')?;
    let n = t.chars().take_while(|x| *x == c).count();
    (n >= 3).then_some((c, n))
}

/// `## <titel> {#<id>}` split into title and id.
fn kopf(line: &str) -> std::result::Result<(String, String), String> {
    let rest = ohne_ende(line)
        .strip_prefix("##")
        .unwrap_or_default()
        .trim();
    let Some(offen) = rest.rfind("{#") else {
        return Err("heading without `{#id}` at the end".into());
    };
    let Some(id) = rest[offen + 2..].strip_suffix('}') else {
        return Err("heading without `{#id}` at the end".into());
    };
    let id = id.trim();
    if !gueltige_id(id) {
        return Err(format!(
            "id `{id}` is not valid (a-z, 0-9 and single `-`, at most {ID_MAX} characters)"
        ));
    }
    let titel = rest[..offen].trim();
    if titel.is_empty() {
        return Err("heading without title".into());
    }
    Ok((titel.to_string(), id.to_string()))
}

/// The idea in `lines[s..e]` (heading at `s`).
fn abschnitt(lines: &[String], s: usize, e: usize) -> std::result::Result<Idee, String> {
    let (titel, id) = kopf(&lines[s])?;
    let mut felder: [Option<String>; 3] = Default::default();
    let mut i = s + 1;
    while i < e && ohne_ende(&lines[i]).trim().is_empty() {
        i += 1;
    }
    while i < e {
        let l = ohne_ende(&lines[i]);
        let Some((key, wert)) = l.split_once(':') else {
            break;
        };
        let Some(n) = FELDER.iter().position(|f| *f == key) else {
            break;
        };
        let wert = wert.trim();
        if felder[n].is_none() && !wert.is_empty() {
            felder[n] = Some(wert.to_string());
        }
        i += 1;
    }
    let mut text: Vec<&str> = lines[i..e].iter().map(|l| ohne_ende(l)).collect();
    while text.first().is_some_and(|l| l.trim().is_empty()) {
        text.remove(0);
    }
    while text.last().is_some_and(|l| l.trim().is_empty()) {
        text.pop();
    }
    let [status, prio, quelle] = felder;
    Ok(Idee {
        id,
        titel,
        status: status
            .map(|s| s.to_lowercase())
            .unwrap_or_else(|| STATUS_STANDARD.into()),
        prio: prio.map(|p| p.to_lowercase()),
        quelle,
        text: text.join("\n"),
        zeile: s + 1,
    })
}

/// Reads the ideas of a file's text. Never fails: what cannot be read is listed in `kaputt`
/// (with line and reason), and a second idea with the same id counts as broken.
pub fn parse(text: &str) -> Ideen {
    let a = aufbau(text);
    let mut out = Ideen {
        vorhanden: true,
        kaputt: a.kaputt,
        ..Ideen::default()
    };
    for &(s, e) in &a.abschnitte {
        match abschnitt(&a.lines, s, e) {
            Ok(idee) if out.ideen.iter().any(|i| i.id == idee.id) => out.kaputt.push(Kaputt {
                zeile: s + 1,
                grund: format!("id `{}` appears twice, the first one counts", idee.id),
            }),
            Ok(idee) => out.ideen.push(idee),
            Err(grund) => out.kaputt.push(Kaputt {
                zeile: s + 1,
                grund,
            }),
        }
    }
    out
}

/// `ideen.md` of the vault if it is a real file (no symlink). `None` if missing.
fn datei(vault: &Vault) -> Result<(PathBuf, bool)> {
    let pfad = vault.root().join(DATEI);
    match std::fs::symlink_metadata(&pfad) {
        Ok(m) if m.file_type().is_symlink() => Err(abgelehnt(format!(
            "{DATEI} is a symbolic link; ideas are only read and written in a real file"
        ))),
        Ok(m) if !m.is_file() => Err(abgelehnt(format!("{DATEI} is not a file"))),
        Ok(_) => Ok((pfad, true)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((pfad, false)),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// Path of `ideen.md` and its text, `None` if the file does not exist.
fn lies_roh(vault: &Vault) -> Result<(PathBuf, Option<String>)> {
    let (pfad, da) = datei(vault)?;
    if !da {
        return Ok((pfad, None));
    }
    match std::fs::read_to_string(&pfad) {
        Ok(text) => Ok((pfad, Some(text))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((pfad, None)),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// All ideas of the vault. A missing file is an empty list with `vorhanden: false`.
pub fn lies(vault: &Vault) -> Result<Ideen> {
    Ok(lies_roh(vault)?
        .1
        .map_or_else(Ideen::default, |text| parse(&text)))
}

/// Line endings to LF (FORMAT.md rule 10, a lone `\r` from old Mac text counts too, and so do
/// U+2028 and U+2029, which YAML reads as line breaks) and control characters dropped: a NUL
/// byte makes Git treat the file as binary.
pub(crate) fn bereinige(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace(['\r', '\u{2028}', '\u{2029}'], "\n")
        .chars()
        .filter(|c| !c.is_control() || *c == '\n' || *c == '\t')
        .collect()
}

fn eine_zeile(wert: &str, was: &str, max: usize) -> Result<String> {
    let wert = bereinige(wert);
    let wert = wert.trim();
    if wert.contains('\n') {
        return Err(abgelehnt(format!("{was} must be one line")));
    }
    if wert.chars().count() > max {
        return Err(abgelehnt(format!("{was} is longer than {max} characters")));
    }
    Ok(wert.to_string())
}

fn pruefe_wort(wert: &str, erlaubt: &[&str], was: &str) -> Result<String> {
    let w = wert.trim().to_lowercase();
    if erlaubt.contains(&w.as_str()) {
        Ok(w)
    } else {
        Err(abgelehnt(format!(
            "{was} `{}` is unknown, allowed: {}",
            wert.trim(),
            erlaubt.join(", ")
        )))
    }
}

fn rendere(idee: &Idee, eol: &str) -> String {
    let mut out = format!(
        "## {} {{#{}}}{eol}status: {}{eol}",
        idee.titel, idee.id, idee.status
    );
    if let Some(p) = &idee.prio {
        out.push_str(&format!("prio: {p}{eol}"));
    }
    if let Some(q) = &idee.quelle {
        out.push_str(&format!("quelle: {q}{eol}"));
    }
    if !idee.text.is_empty() {
        out.push_str(eol);
        for zeile in idee.text.split('\n') {
            out.push_str(zeile);
            out.push_str(eol);
        }
    }
    out
}

/// A free id from the title: its slug, shortened, with `-2`, `-3` … if taken.
fn neue_id(titel: &str, vergeben: &[&str]) -> String {
    let mut basis = slug::slug(titel);
    basis.truncate(ID_MAX - 4);
    let basis = basis.trim_end_matches('-').to_string();
    let mut id = basis.clone();
    let mut n = 2;
    while vergeben.contains(&id.as_str()) {
        id = format!("{basis}-{n}");
        n += 1;
    }
    id
}

/// Empty file text with the frontmatter of a new `ideen.md`.
fn neue_datei() -> String {
    let mut doc = Document::new(Id::new(), "ideen", "Ideen");
    doc.body =
        "Ideen für die Lernplattform, eine je Überschrift. Format: docs/FORMAT.md, „Ideen“.\n"
            .into();
    doc.render()
}

/// Adds an idea or changes one, atomically. Only the lines of that idea change (a new one is
/// appended at the end); the rest of the file stays byte for byte. If the result would read
/// differently anywhere else (a `## ` line or an open code block in the text), nothing is
/// written. A missing `ideen.md` is created.
///
/// Parallel calls in this process wait for each other. Against other writers (a second
/// server, Obsidian, a sync) the file is read again right before the write; if it changed,
/// the change is planned anew on the new text, so an idea written meanwhile stays. Only the
/// moment between that read and the rename stays open; a new file never replaces another.
pub fn idee_setzen(vault: &Vault, eingabe: &IdeeSetzen) -> Result<Gesetzt> {
    setze_mit(vault, eingabe, || {})
}

/// [`idee_setzen`]; `vor_dem_vergleich` runs after planning, so tests can change the file there.
fn setze_mit(
    vault: &Vault,
    eingabe: &IdeeSetzen,
    mut vor_dem_vergleich: impl FnMut(),
) -> Result<Gesetzt> {
    // Writes are atomic, so a panic in another write leaves nothing half-done; a poisoned
    // lock is safe to take over.
    let _guard = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    for _ in 0..VERSUCHE {
        let (pfad, stand) = lies_roh(vault)?;
        let alt = stand.clone().unwrap_or_else(neue_datei);
        let (out, gesetzt) = plane(&alt, eingabe)?;
        vor_dem_vergleich();
        if lies_roh(vault)?.1 != stand {
            continue;
        }
        if stand.is_some() {
            write_atomic(&pfad, out.as_bytes())?;
            return Ok(gesetzt);
        }
        match write_atomic_new(&pfad, out.as_bytes()) {
            Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::AlreadyExists => {
            }
            ergebnis => return ergebnis.map(|()| gesetzt),
        }
    }
    Err(abgelehnt(format!(
        "{DATEI} keeps changing while writing; nothing written, please try again"
    )))
}

/// The new text of the file and the idea as it will read there. Writes nothing.
fn plane(alt: &str, eingabe: &IdeeSetzen) -> Result<(String, Gesetzt)> {
    let (bom, rest) = match alt.strip_prefix('\u{feff}') {
        Some(r) => ("\u{feff}", r),
        None => ("", alt),
    };
    let a = aufbau(rest);
    let vorher = parse(rest);
    let eol = if a.lines.first().is_some_and(|l| l.ends_with("\r\n")) {
        "\r\n"
    } else {
        "\n"
    };

    let id = match eingabe
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(id) => {
            let id = id.to_lowercase();
            if !gueltige_id(&id) {
                return Err(abgelehnt(format!(
                    "id `{id}` is not valid (a-z, 0-9 and single `-`, at most {ID_MAX} characters)"
                )));
            }
            Some(id)
        }
        None => None,
    };
    // The section of the existing idea, found by its heading (broken twins are not touched).
    let bestehend = id.as_ref().and_then(|id| {
        a.abschnitte.iter().copied().find(|&(s, e)| {
            abschnitt(&a.lines, s, e).is_ok_and(|i| &i.id == id)
                && vorher.ideen.iter().any(|i| &i.id == id && i.zeile == s + 1)
        })
    });
    let alte = bestehend.and_then(|(s, e)| abschnitt(&a.lines, s, e).ok());

    let titel = match (&eingabe.titel, &alte) {
        (Some(t), _) => eine_zeile(t, "titel", TITEL_MAX)?,
        (None, Some(a)) => a.titel.clone(),
        (None, None) => String::new(),
    };
    if titel.is_empty() {
        return Err(abgelehnt("titel is empty"));
    }
    if titel.contains("{#") {
        return Err(abgelehnt("titel must not contain `{#`"));
    }
    let status = match (&eingabe.status, &alte) {
        (Some(s), _) => pruefe_wort(s, STATUS, "status")?,
        (None, Some(a)) => a.status.clone(),
        (None, None) => STATUS_STANDARD.into(),
    };
    let leer_heisst_weg = |neu: &Option<String>, alt: Option<&String>| match neu {
        Some(n) if n.trim().is_empty() => None,
        Some(n) => Some(n.clone()),
        None => alt.cloned(),
    };
    let prio = leer_heisst_weg(&eingabe.prio, alte.as_ref().and_then(|i| i.prio.as_ref()))
        .map(|p| pruefe_wort(&p, PRIO, "prio"))
        .transpose()?;
    let quelle = leer_heisst_weg(
        &eingabe.quelle,
        alte.as_ref().and_then(|i| i.quelle.as_ref()),
    )
    .map(|q| eine_zeile(&q, "quelle", QUELLE_MAX))
    .transpose()?;
    let text = match (&eingabe.text, &alte) {
        (Some(t), _) => {
            let t = bereinige(t);
            if t.len() > TEXT_MAX {
                return Err(abgelehnt(format!(
                    "text is longer than {} KiB",
                    TEXT_MAX / 1024
                )));
            }
            let zeilen: Vec<&str> = t.lines().map(str::trim_end).collect();
            let start = zeilen
                .iter()
                .position(|l| !l.is_empty())
                .unwrap_or(zeilen.len());
            let ende = zeilen
                .iter()
                .rposition(|l| !l.is_empty())
                .map_or(start, |e| e + 1);
            zeilen[start..ende].join("\n")
        }
        (None, Some(a)) => a.text.clone(),
        (None, None) => String::new(),
    };
    let vergeben: Vec<&str> = vorher.ideen.iter().map(|i| i.id.as_str()).collect();
    let id = match id {
        Some(id) => id,
        None => neue_id(&titel, &vergeben),
    };

    let mut idee = Idee {
        id,
        titel,
        status,
        prio,
        quelle,
        text,
        zeile: 0,
    };
    if bestehend.is_none() {
        // A new idea would land inside the open code block, so say what to fix.
        if let Some(k) = vorher.kaputt.iter().find(|k| k.grund == ZAUN_OFFEN) {
            return Err(abgelehnt(format!(
                "{DATEI} has an open code block at line {}, please close it; nothing written",
                k.zeile
            )));
        }
    }
    let block = rendere(&idee, eol);
    let mut lines = a.lines.clone();
    let neu = match bestehend {
        Some((s, e)) => {
            // Blank lines that separated the old section from the next one stay.
            let mut leer = e;
            while leer > s + 1 && ohne_ende(&lines[leer - 1]).trim().is_empty() {
                leer -= 1;
            }
            lines.splice(s..leer, [block]);
            false
        }
        None => {
            if let Some(letzte) = lines.last_mut() {
                if !letzte.ends_with('\n') {
                    letzte.push_str(eol);
                }
                if !ohne_ende(letzte).trim().is_empty() {
                    lines.push(eol.to_string());
                }
            }
            lines.push(block);
            true
        }
    };
    let out = format!("{bom}{}", lines.concat());

    // Read back: the idea as intended, every other idea and every broken part unchanged.
    let nachher = parse(&out);
    let ohne_zeile = |i: &Idee| Idee {
        zeile: 0,
        ..i.clone()
    };
    let gelesen = nachher
        .ideen
        .iter()
        .find(|i| i.id == idee.id)
        .map(ohne_zeile);
    let andere = |l: &Ideen| -> Vec<Idee> {
        l.ideen
            .iter()
            .filter(|i| i.id != idee.id)
            .map(ohne_zeile)
            .collect()
    };
    let gruende = |l: &Ideen| -> Vec<String> { l.kaputt.iter().map(|k| k.grund.clone()).collect() };
    let ohne_zaun = |mut g: Vec<String>| {
        g.retain(|x| x != ZAUN_OFFEN);
        g
    };
    // Closing an open code block by changing its idea is the one repair that is allowed.
    let kaputt_gleich =
        gruende(&nachher) == gruende(&vorher) || gruende(&nachher) == ohne_zaun(gruende(&vorher));
    if gelesen.as_ref() != Some(&idee) || andere(&nachher) != andere(&vorher) || !kaputt_gleich {
        return Err(abgelehnt(
            "the idea would change how the rest of ideen.md reads (a `## ` line or an open code block in the text?); nothing written",
        ));
    }
    idee.zeile = nachher
        .ideen
        .iter()
        .find(|i| i.id == idee.id)
        .map_or(0, |i| i.zeile);
    Ok((out, Gesetzt { idee, neu }))
}

/// An idea from an AI: always a new one with `status: vorschlag`, never changes or removes
/// anything that is there. The id comes from the title.
pub fn idee_vorschlagen(
    vault: &Vault,
    titel: &str,
    text: &str,
    prio: Option<&str>,
    quelle: &str,
) -> Result<Gesetzt> {
    idee_setzen(vault, &vorschlag(titel, text, prio, quelle))
}

/// What [`idee_vorschlagen`] would do, with all its checks, without writing.
pub fn idee_planen(
    vault: &Vault,
    titel: &str,
    text: &str,
    prio: Option<&str>,
    quelle: &str,
) -> Result<Gesetzt> {
    let (_, stand) = lies_roh(vault)?;
    let alt = stand.unwrap_or_else(neue_datei);
    plane(&alt, &vorschlag(titel, text, prio, quelle)).map(|(_, gesetzt)| gesetzt)
}

fn vorschlag(titel: &str, text: &str, prio: Option<&str>, quelle: &str) -> IdeeSetzen {
    IdeeSetzen {
        id: None,
        titel: Some(titel.to_string()),
        status: Some(STATUS_VORSCHLAG.into()),
        prio: prio.map(str::to_string),
        quelle: Some(quelle.to_string()),
        text: Some(text.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    fn lies_text(v: &Vault) -> String {
        std::fs::read_to_string(v.root().join(DATEI)).unwrap()
    }

    const DATEI_TEXT: &str = "---\nid: 01JD0000000000000000000010\ntyp: ideen\nschema: 1\ntitel: Ideen\n---\nVorwort.\n\n## Ideen-Liste in der App {#ideen-liste}\nstatus: geplant\nprio: hoch\nquelle: nutzer\n\nJede KI liest sie über MCP.\n\n```text\n## kein Kopf\n```\n\n## Kaputt ohne id\nText\n\n## Ohne Felder {#ohne-felder}\nNur Text.\n\n## Doppelt {#ideen-liste}\nstatus: offen\n";

    fn setze(id: Option<&str>, titel: Option<&str>) -> IdeeSetzen {
        IdeeSetzen {
            id: id.map(str::to_string),
            titel: titel.map(str::to_string),
            ..IdeeSetzen::default()
        }
    }

    #[test]
    fn parses_tolerantly() {
        let i = parse(DATEI_TEXT);
        assert_eq!(i.ideen.len(), 2, "{i:?}");
        let a = &i.ideen[0];
        assert_eq!(a.id, "ideen-liste");
        assert_eq!(a.titel, "Ideen-Liste in der App");
        assert_eq!(a.status, "geplant");
        assert_eq!(a.prio.as_deref(), Some("hoch"));
        assert_eq!(a.quelle.as_deref(), Some("nutzer"));
        // A `## ` line in a code block is text, not a new idea.
        assert_eq!(
            a.text,
            "Jede KI liest sie über MCP.\n\n```text\n## kein Kopf\n```"
        );
        assert_eq!(a.zeile, 9);
        let b = &i.ideen[1];
        assert_eq!((b.id.as_str(), b.status.as_str()), ("ohne-felder", "offen"));
        assert_eq!(b.text, "Nur Text.");
        assert_eq!(b.prio, None);
        assert_eq!(i.kaputt.len(), 2, "{:?}", i.kaputt);
        assert!(i.kaputt[0].grund.contains("{#id}"));
        assert_eq!(i.kaputt[0].zeile, 20);
        assert!(i.kaputt[1].grund.contains("twice"));

        // Garbage, CRLF, a BOM and a frontmatter that is never closed: still no panic.
        let i = parse("\u{feff}---\r\ntyp: ideen\r\n## A {#a}\r\nstatus: Erledigt\r\n");
        assert_eq!(i.kaputt[0].grund, "frontmatter is not closed with `---`");
        assert_eq!(i.ideen[0].status, "erledigt");
        assert!(parse("").ideen.is_empty());
        assert!(parse("## {#}\n## x {#X}\n##\n").ideen.is_empty());
        let falsch = parse("---\ntyp: notiz\n---\n## A {#a}\n");
        assert!(falsch.kaputt[0].grund.contains("typ"));
        assert_eq!(falsch.ideen.len(), 1);
    }

    #[test]
    fn the_list_carries_the_allowed_and_active_values() {
        let (_d, v) = vault();
        for i in [lies(&v).unwrap(), parse("## A {#a}\nstatus: später\n")] {
            assert_eq!(i.status_werte, STATUS);
            assert_eq!(i.prio_werte, PRIO);
            assert_eq!(i.aktiv_werte, AKTIV);
        }
        // Every active status can be written; an unknown one is kept, but not active.
        assert!(AKTIV.iter().all(|a| STATUS.contains(a)));
        let i = parse("## A {#a}\nstatus: später\n");
        assert_eq!(i.ideen[0].status, "später");
        assert!(!i.aktiv_werte.contains(&i.ideen[0].status));
    }

    #[test]
    fn a_missing_file_is_an_empty_list_and_is_created_on_first_write() {
        let (_d, v) = vault();
        let leer = lies(&v).unwrap();
        assert!(!leer.vorhanden && leer.ideen.is_empty());

        let g = idee_vorschlagen(
            &v,
            "Dunkles Thema für Applets",
            "Kontrast prüfen.",
            Some("Mittel"),
            "mcp",
        )
        .unwrap();
        assert!(g.neu);
        assert_eq!(g.idee.id, "dunkles-thema-fuer-applets");
        assert_eq!(g.idee.status, "vorschlag");
        assert_eq!(g.idee.prio.as_deref(), Some("mittel"));
        let text = lies_text(&v);
        let doc = frontmatter::parse(&text).unwrap();
        assert_eq!(doc.get_str("typ"), Some("ideen"));
        assert!(doc.id().is_some());
        assert!(text.ends_with(
            "\n\n## Dunkles Thema für Applets {#dunkles-thema-fuer-applets}\nstatus: vorschlag\nprio: mittel\nquelle: mcp\n\nKontrast prüfen.\n"
        ), "{text}");
        let i = lies(&v).unwrap();
        assert!(i.vorhanden && i.kaputt.is_empty());
        assert_eq!(i.ideen, vec![g.idee]);
    }

    #[test]
    fn proposing_never_changes_existing_ideas() {
        let (_d, v) = vault();
        std::fs::write(v.root().join(DATEI), DATEI_TEXT).unwrap();
        let g = idee_vorschlagen(&v, "Ideen-Liste", "Doppelt?", None, "mcp").unwrap();
        // The title's id is taken: a new id, the old idea and every byte before stay.
        assert_eq!(g.idee.id, "ideen-liste-2");
        assert!(g.neu);
        let text = lies_text(&v);
        assert!(text.starts_with(DATEI_TEXT), "{text}");
        assert_eq!(
            &text[DATEI_TEXT.len()..],
            "\n## Ideen-Liste {#ideen-liste-2}\nstatus: vorschlag\nquelle: mcp\n\nDoppelt?\n"
        );
        let i = lies(&v).unwrap();
        assert_eq!(i.ideen.len(), 3);
        assert_eq!(i.kaputt.len(), 2);
    }

    #[test]
    fn setting_changes_only_that_section() {
        let (_d, v) = vault();
        std::fs::write(v.root().join(DATEI), DATEI_TEXT).unwrap();
        let g = idee_setzen(
            &v,
            &IdeeSetzen {
                status: Some("Erledigt".into()),
                prio: Some(String::new()),
                ..setze(Some("Ohne-Felder"), None)
            },
        )
        .unwrap();
        assert!(!g.neu);
        assert_eq!(g.idee.status, "erledigt");
        assert_eq!(g.idee.titel, "Ohne Felder");
        assert_eq!(g.idee.text, "Nur Text.");
        assert_eq!(
            lies_text(&v),
            DATEI_TEXT.replace(
                "## Ohne Felder {#ohne-felder}\nNur Text.\n",
                "## Ohne Felder {#ohne-felder}\nstatus: erledigt\n\nNur Text.\n"
            )
        );

        // New title and text for the first idea; the code block goes with the old text.
        idee_setzen(
            &v,
            &IdeeSetzen {
                text: Some("Neu.\r\n".into()),
                quelle: Some(String::new()),
                ..setze(Some("ideen-liste"), Some("Ideen im Vault"))
            },
        )
        .unwrap();
        let i = lies(&v).unwrap();
        let a = &i.ideen[0];
        assert_eq!(
            (
                a.titel.as_str(),
                a.status.as_str(),
                a.prio.as_deref(),
                a.quelle.as_deref(),
                a.text.as_str()
            ),
            ("Ideen im Vault", "geplant", Some("hoch"), None, "Neu.")
        );
        assert!(lies_text(&v).contains("Neu.\n\n## Kaputt ohne id\n"));
        // The broken heading and the duplicate are left as they were.
        assert_eq!(i.kaputt.len(), 2);
        assert!(lies_text(&v).ends_with("## Doppelt {#ideen-liste}\nstatus: offen\n"));

        // An unknown id with a title adds the idea under that id.
        let g = idee_setzen(&v, &setze(Some("eigene-id"), Some("Eigene"))).unwrap();
        assert!(g.neu);
        assert_eq!(
            (g.idee.id.as_str(), g.idee.status.as_str()),
            ("eigene-id", "offen")
        );
    }

    #[test]
    fn bad_input_writes_nothing() {
        let (_d, v) = vault();
        std::fs::write(v.root().join(DATEI), DATEI_TEXT).unwrap();
        let fall = |e: IdeeSetzen| {
            assert!(idee_setzen(&v, &e).is_err(), "{e:?}");
            assert_eq!(lies_text(&v), DATEI_TEXT);
        };
        fall(setze(None, None));
        fall(setze(None, Some("  ")));
        fall(setze(None, Some("a\nb")));
        fall(setze(None, Some("Mit {#id}")));
        fall(setze(Some("Ungültig id"), Some("X")));
        fall(setze(Some("neu"), None));
        fall(IdeeSetzen {
            status: Some("fertig".into()),
            ..setze(None, Some("X"))
        });
        fall(IdeeSetzen {
            prio: Some("dringend".into()),
            ..setze(None, Some("X"))
        });
        // A `## ` line would split the text into a second idea.
        fall(IdeeSetzen {
            text: Some("a\n## Zweite {#zweite}\n".into()),
            ..setze(None, Some("X"))
        });
        // An open code block would swallow the ideas after it.
        fall(IdeeSetzen {
            text: Some("```\noffen".into()),
            ..setze(Some("ideen-liste"), None)
        });
        fall(IdeeSetzen {
            text: Some("x".repeat(TEXT_MAX + 1)),
            ..setze(None, Some("X"))
        });
        // No temp file is left behind.
        let n = std::fs::read_dir(v.root())
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".tmp")
            })
            .count();
        assert_eq!(n, 0);
    }

    #[test]
    fn an_open_code_block_is_reported_and_refused() {
        // In an empty vault and with an existing file: nothing written, the next idea works.
        let (_d, v) = vault();
        assert!(idee_vorschlagen(&v, "Erste", "```\noffen", None, "mcp").is_err());
        assert!(!v.root().join(DATEI).exists(), "no half-way file");
        idee_vorschlagen(&v, "Zweite", "Text", None, "mcp").unwrap();
        let davor = lies_text(&v);
        assert!(idee_vorschlagen(&v, "Dritte", "~~~\noffen", None, "mcp").is_err());
        assert_eq!(lies_text(&v), davor);
        // A closed block is fine, and so is a longer fence around a shorter one.
        idee_vorschlagen(&v, "Vierte", "```text\nx\n```", None, "mcp").unwrap();
        idee_vorschlagen(&v, "Fünfte", "````\n```\n````", None, "mcp").unwrap();
        idee_vorschlagen(&v, "Sechste", "Danach geht es weiter.", None, "mcp").unwrap();
        let i = lies(&v).unwrap();
        assert_eq!(i.ideen.len(), 4, "{i:?}");
        assert!(i.kaputt.is_empty(), "{:?}", i.kaputt);
    }

    #[test]
    fn a_file_with_an_open_code_block_can_be_repaired() {
        let (_d, v) = vault();
        let roh = "---\nid: 01JD0000000000000000000010\ntyp: ideen\nschema: 1\ntitel: Ideen\n---\n## A {#a}\nstatus: offen\n\nx\n\n## B {#b}\nstatus: offen\n\n```\noffen\n";
        std::fs::write(v.root().join(DATEI), roh).unwrap();
        let i = lies(&v).unwrap();
        assert_eq!(i.ideen.len(), 2);
        assert_eq!(i.kaputt[0].zeile, 15);
        assert_eq!(i.kaputt[0].grund, ZAUN_OFFEN);

        // Appending names the line instead of swallowing the new idea.
        let err = idee_vorschlagen(&v, "C", "", None, "mcp").unwrap_err();
        assert!(err.to_string().contains("line 15"), "{err}");
        assert_eq!(lies_text(&v), roh);

        // Other ideas can still be changed, and the open block can be closed.
        idee_setzen(
            &v,
            &IdeeSetzen {
                status: Some("geplant".into()),
                ..setze(Some("a"), None)
            },
        )
        .unwrap();
        idee_setzen(
            &v,
            &IdeeSetzen {
                text: Some("```\nzu\n```".into()),
                ..setze(Some("b"), None)
            },
        )
        .unwrap();
        assert!(lies(&v).unwrap().kaputt.is_empty());
        idee_vorschlagen(&v, "C", "", None, "mcp").unwrap();
        assert_eq!(lies(&v).unwrap().ideen.len(), 3);
    }

    #[test]
    fn line_separators_become_line_breaks() {
        let (_d, v) = vault();
        let g = idee_vorschlagen(&v, "A", "a\u{2028}b\u{2029}c", None, "mcp").unwrap();
        assert_eq!(g.idee.text, "a\nb\nc");
        assert!(idee_vorschlagen(&v, "x\u{2028}y", "", None, "mcp").is_err());
    }

    #[test]
    fn parallel_proposals_keep_every_idea() {
        let (_d, v) = vault();
        idee_vorschlagen(&v, "Start", "", None, "mcp").unwrap();
        std::thread::scope(|s| {
            for n in 0..8 {
                let v = &v;
                s.spawn(move || {
                    for k in 0..5 {
                        idee_vorschlagen(v, &format!("Idee {n} {k}"), "x", None, "mcp").unwrap();
                    }
                });
            }
        });
        let i = lies(&v).unwrap();
        assert_eq!(i.ideen.len(), 41, "{:?}", i.kaputt);
        assert!(i.kaputt.is_empty(), "{:?}", i.kaputt);
    }

    /// Another writer adds an idea at the end of the file.
    fn fremde_idee(v: &Vault) {
        let pfad = v.root().join(DATEI);
        let text = std::fs::read_to_string(&pfad).unwrap_or_else(|_| neue_datei());
        std::fs::write(
            pfad,
            format!("{text}\n## Fremd {{#fremd}}\nstatus: offen\n"),
        )
        .unwrap();
    }

    #[test]
    fn a_change_from_outside_during_the_write_is_kept() {
        for vorhanden in [true, false] {
            let (_d, v) = vault();
            if vorhanden {
                idee_vorschlagen(&v, "Start", "", None, "mcp").unwrap();
            }
            let mut einmal = true;
            let g = setze_mit(&v, &setze(None, Some("Meine")), || {
                if std::mem::take(&mut einmal) {
                    fremde_idee(&v);
                }
            })
            .unwrap();
            assert!(g.neu);
            let i = lies(&v).unwrap();
            assert!(i.ideen.iter().any(|x| x.id == "fremd"), "{i:?}");
            assert!(i.ideen.iter().any(|x| x.id == "meine"), "{i:?}");
            assert_eq!(g.idee.zeile, i.ideen.last().unwrap().zeile);
        }
    }

    #[test]
    fn a_file_that_never_settles_is_not_overwritten() {
        let (_d, v) = vault();
        idee_vorschlagen(&v, "Start", "", None, "mcp").unwrap();
        let mut n = 0;
        let err = setze_mit(&v, &setze(None, Some("Meine")), || {
            n += 1;
            let mut text = lies_text(&v);
            text.push_str(&format!("\n## Fremd {n} {{#fremd-{n}}}\nstatus: offen\n"));
            std::fs::write(v.root().join(DATEI), text).unwrap();
        })
        .unwrap_err();
        assert!(err.to_string().contains("keeps changing"), "{err}");
        let i = lies(&v).unwrap();
        assert_eq!(i.ideen.len(), 1 + VERSUCHE, "{i:?}");
        assert!(!i.ideen.iter().any(|x| x.id == "meine"));
    }

    #[test]
    fn crlf_files_get_crlf_sections() {
        let (_d, v) = vault();
        let roh = "---\r\nid: 01JD0000000000000000000010\r\ntyp: ideen\r\nschema: 1\r\ntitel: Ideen\r\n---\r\n## A {#a}\r\nstatus: offen\r\n";
        std::fs::write(v.root().join(DATEI), roh).unwrap();
        idee_vorschlagen(&v, "B", "Text", None, "mcp").unwrap();
        assert_eq!(
            lies_text(&v),
            format!("{roh}\r\n## B {{#b}}\r\nstatus: vorschlag\r\nquelle: mcp\r\n\r\nText\r\n")
        );
    }

    #[test]
    fn symlinks_are_refused() {
        let (_d, v) = vault();
        let draussen = tempfile::tempdir().unwrap();
        let ziel = draussen.path().join("fremd.md");
        std::fs::write(&ziel, DATEI_TEXT).unwrap();
        #[cfg(unix)]
        let ok = std::os::unix::fs::symlink(&ziel, v.root().join(DATEI)).is_ok();
        #[cfg(windows)]
        let ok = std::os::windows::fs::symlink_file(&ziel, v.root().join(DATEI)).is_ok();
        if !ok {
            // Windows without developer mode cannot create symlinks.
            return;
        }
        assert!(lies(&v).unwrap_err().to_string().contains("symbolic link"));
        assert!(idee_vorschlagen(&v, "X", "", None, "mcp").is_err());
        assert_eq!(std::fs::read_to_string(&ziel).unwrap(), DATEI_TEXT);
    }

    #[test]
    fn a_folder_named_like_the_file_is_refused() {
        let (_d, v) = vault();
        std::fs::create_dir(v.root().join(DATEI)).unwrap();
        assert!(lies(&v).is_err());
        assert!(idee_vorschlagen(&v, "X", "", None, "mcp").is_err());
    }
}
