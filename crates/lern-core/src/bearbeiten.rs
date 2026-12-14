//! Small edits the user makes in the app: the exam details of a subject, the title of a subject,
//! topic, chapter or lesson, and the place of topics, which he may also create. Content stays
//! with the MCP.
//!
//! Only the frontmatter lines in question change (or are added before the closing `---`, or
//! removed); everything else, including comments, quoting, a BOM and CRLF, stays byte for byte,
//! because a re-serialized file would cause needless conflicts with Obsidian and git. After the
//! edit the whole frontmatter must read back as before with only those keys changed, otherwise
//! nothing is written. File names never change: objects are found by their id.
//!
//! Objects imported from elsewhere carry `herkunft` and are read-only here (council 29. 10.):
//! their source owns them, and a later import would overwrite the change anyway.

use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use serde_yaml::Value;

use crate::angaben::{Hilfsmittel, Termin, MODI};
use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::fachformat::{self, Form};
use crate::felder;
use crate::frontmatter::{self, line_ending, Document};
use crate::uebersicht::{self, Prio};
use crate::vault::Vault;

mod themen;

pub use themen::{thema_anlegen, verschiebe_thema, KapitelZiel, ThemaAngelegt};

fn invalid(message: impl Into<String>) -> Error {
    Error::InvalidObject(message.into())
}

/// One line change: `Some((yaml, value))` sets the top-level line `key: <yaml>`, `None`
/// removes it. `value` is what the line must read back as.
pub(crate) type Aenderung<'a> = (&'a str, Option<(String, Value)>);

/// A planned write: the file as it is and as it will be.
struct Plan {
    path: PathBuf,
    alt: String,
    neu: String,
}

/// Sets (`Some((yaml, value))`) or removes (`None`) the top-level line `key: <yaml>` of a file.
fn setze_zeile(path: &Path, key: &str, wert: Option<(&str, Value)>) -> Result<()> {
    let wert = wert.map(|(y, v)| (y.to_string(), v));
    match plane(path, &[(key, wert)])? {
        Some(plan) => write_atomic(&plan.path, plan.neu.as_bytes()),
        None => Ok(()),
    }
}

/// Sets or removes several top-level frontmatter keys of one file in one atomic write; every
/// other byte stays. With `folgezeilen`, a key's value may span the following lines (a block
/// scalar like `antwort: |`, a list); they are replaced or removed with the key line. With
/// `herkunft_sperrt`, imported objects are refused. Returns whether the file was written.
pub(crate) fn setze_zeilen(
    path: &Path,
    aenderungen: &[Aenderung<'_>],
    herkunft_sperrt: bool,
    folgezeilen: bool,
) -> Result<bool> {
    match plane_mit(path, aenderungen, herkunft_sperrt, folgezeilen)? {
        Some(plan) => write_atomic(&plan.path, plan.neu.as_bytes()).map(|()| true),
        None => Ok(false),
    }
}

/// Like [`setze_zeilen`] for `fach.md`: a change that breaks the rule of a changed field
/// (`felder::fach_pruefen`) writes nothing, so the MCP accepts what the app wrote.
fn setze_fach(
    vault: &Vault,
    path: &Path,
    aenderungen: &[Aenderung<'_>],
    herkunft_sperrt: bool,
    folgezeilen: bool,
) -> Result<()> {
    let Some(plan) = plane_mit(path, aenderungen, herkunft_sperrt, folgezeilen)? else {
        return Ok(());
    };
    let doc = frontmatter::parse(&plan.neu).map_err(invalid)?;
    felder::aenderung_pruefen(felder::fach_pruefen(vault, &doc, &plan.neu), aenderungen)?;
    write_atomic(&plan.path, plan.neu.as_bytes())?;
    // Changed exam details go into the log (0.8.20, `docs/format/fach.md`); the file wins if
    // logging fails, so a full disk never undoes an edit that was written.
    let Ok(alt) = frontmatter::parse(&plan.alt) else {
        return Ok(());
    };
    let Some(fach) = doc.id() else {
        return Ok(());
    };
    for (feld, _) in aenderungen {
        let (vorher, nachher) = (alt.meta.get(*feld), doc.meta.get(*feld));
        if vorher == nachher {
            continue;
        }
        let log_res = if fachformat::ANGABEN.contains(feld) {
            fachformat::angabe_protokollieren(vault, fach, feld, vorher, nachher, None)
        } else if fachformat::SCHALTER.contains(feld) {
            fachformat::schalter_protokollieren(vault, fach, None, feld, vorher, nachher, None)
        } else {
            Ok(())
        };
        if let Err(err) = log_res {
            crate::applog::schreibe(
                vault,
                "Fach-Log",
                &format!("Änderung an `{feld}` ({fach}) nicht protokolliert: {err}"),
            );
        }
    }
    Ok(())
}

/// Writes all plans, each file atomically. If one fails, the files already written get their
/// old text back, so a change across files happens completely or not at all.
fn schreibe_alle(
    plaene: &[Plan],
    mut schreibe: impl FnMut(&Path, &[u8]) -> Result<()>,
) -> Result<()> {
    for (i, plan) in plaene.iter().enumerate() {
        if let Err(e) = schreibe(&plan.path, plan.neu.as_bytes()) {
            for frueher in plaene[..i].iter().rev() {
                // Best effort: the first error is the one worth reporting.
                let _ = write_atomic(&frueher.path, frueher.alt.as_bytes());
            }
            return Err(e);
        }
    }
    Ok(())
}

/// Plans line changes of one file without writing anything, as the app edits: imported
/// objects are refused, only single lines change. `None` if nothing would change.
fn plane(path: &Path, aenderungen: &[Aenderung]) -> Result<Option<Plan>> {
    plane_mit(path, aenderungen, true, false)
}

/// True for a line that continues the value of the key above it: indented, or a block
/// sequence item at column 0 (`key:` followed by `- a`).
fn folgezeile(line: &str) -> bool {
    line.starts_with([' ', '\t'])
        || line
            .strip_prefix('-')
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace))
}

/// Like [`plane`], with the two options of [`setze_zeilen`]. Without `folgezeilen` only the
/// key line changes, and a value on following lines fails the read-back check.
fn plane_mit(
    path: &Path,
    aenderungen: &[Aenderung],
    herkunft_sperrt: bool,
    folgezeilen: bool,
) -> Result<Option<Plan>> {
    let text = std::fs::read_to_string(path).map_err(io(path))?;
    let neu = aendere_text(path, &text, aenderungen, herkunft_sperrt, folgezeilen)?;
    Ok((neu != text).then(|| Plan {
        path: path.to_path_buf(),
        alt: text,
        neu,
    }))
}

/// Replaces everything below the frontmatter; the frontmatter stays byte for byte. The body gets
/// the line ending the file has, so a file from Windows does not end up with two kinds.
pub(crate) fn mit_koerper(text: &str, koerper: &str) -> Result<String> {
    let rest = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut zeilen = rest.split_inclusive('\n');
    let mut pos = text.len() - rest.len();
    match zeilen.next() {
        Some(erste) if erste.trim_end() == "---" => pos += erste.len(),
        _ => return Err(invalid("no frontmatter")),
    }
    for z in zeilen {
        pos += z.len();
        if z.trim_end() == "---" {
            let kopf = &text[..pos];
            let eol = if kopf.contains("\r\n") { "\r\n" } else { "\n" };
            let trenner = if kopf.ends_with('\n') { "" } else { eol };
            let koerper = koerper.replace("\r\n", "\n").replace('\n', eol);
            return Ok(format!("{kopf}{trenner}{koerper}"));
        }
    }
    Err(invalid("frontmatter is not closed"))
}

/// The line changes of [`plane_mit`] on a text in memory, for a caller that does more with it.
/// Returns the text as it would be; `path` only names the file in messages.
pub(crate) fn aendere_text(
    path: &Path,
    text: &str,
    aenderungen: &[Aenderung],
    herkunft_sperrt: bool,
    folgezeilen: bool,
) -> Result<String> {
    let doc = frontmatter::parse(text).map_err(|message| Error::Frontmatter {
        path: path.to_path_buf(),
        message,
    })?;
    if herkunft_sperrt && doc.meta.get("herkunft").is_some() {
        return Err(invalid(format!(
            "{} is imported (herkunft) and read-only in the app",
            path.display()
        )));
    }

    let (bom, rest) = match text.strip_prefix('\u{feff}') {
        Some(rest) => ("\u{feff}", rest),
        None => ("", text),
    };
    let mut lines: Vec<String> = rest.split_inclusive('\n').map(str::to_string).collect();
    if lines.first().map(|l| l.trim_end()) != Some("---") {
        return Err(invalid("frontmatter is not closed"));
    }
    // The whole frontmatter as it must read back: unchanged except for these keys.
    let mut erwartet = doc.meta.clone();
    for (key, wert) in aenderungen {
        let close = lines
            .iter()
            .skip(1)
            .position(|l| l.trim_end() == "---")
            .map(|i| i + 1)
            .ok_or_else(|| invalid("frontmatter is not closed"))?;
        let prefix = format!("{key}:");
        let gefunden = lines[1..close]
            .iter()
            .position(|l| l.starts_with(&prefix))
            .map(|i| i + 1);
        match wert {
            Some((_, v)) => {
                erwartet.insert(Value::String(key.to_string()), v.clone());
            }
            None => {
                erwartet.remove(*key);
            }
        }
        // Lines `i..ende` hold the key and its value; blank lines count only inside the value.
        let ende = |i: usize| {
            let mut ende = i + 1;
            if folgezeilen {
                for (k, l) in lines.iter().enumerate().take(close).skip(i + 1) {
                    if folgezeile(l) {
                        ende = k + 1;
                    } else if !l.trim().is_empty() {
                        break;
                    }
                }
            }
            ende
        };
        // A multi-line value (block scalar) gets the file's own line ending on every line.
        let zeile = |eol: &str, yaml: &str| format!("{key}: {}{eol}", yaml.replace('\n', eol));
        match (gefunden, wert.as_ref().map(|(y, _)| y)) {
            (Some(i), Some(yaml)) => {
                let neu = zeile(line_ending(&lines[i]), yaml);
                let bis = ende(i);
                lines.splice(i..bis, [neu]);
            }
            (Some(i), None) => {
                let bis = ende(i);
                lines.drain(i..bis);
            }
            (None, Some(yaml)) => {
                let eol = if line_ending(&lines[close]) == "\r\n" {
                    "\r\n"
                } else {
                    "\n"
                };
                lines.insert(close, zeile(eol, yaml));
            }
            (None, None) => {}
        }
    }

    let out = format!("{bom}{}", lines.concat());
    if out == text && doc.meta == erwartet {
        return Ok(out);
    }
    // Forms the line edit cannot handle (`key : x`, the value on the next line, a block
    // scalar) would leave a file that reads differently. Then nothing is written.
    match frontmatter::parse(&out) {
        Ok(neu) if neu.meta == erwartet && neu.body == doc.body => Ok(out),
        _ => {
            let keys: Vec<&str> = aenderungen.iter().map(|(k, _)| *k).collect();
            Err(invalid(format!(
                "line `{}` not found unambiguously in {}, please change it by hand",
                keys.join("`, `"),
                path.display()
            )))
        }
    }
}

/// A title as one YAML scalar on one line, quoted when YAML needs it.
pub(crate) fn titel_yaml(titel: &str) -> Result<(String, String)> {
    let titel = titel.trim();
    if titel.is_empty() {
        return Err(invalid("title is empty"));
    }
    if titel.contains(['\n', '\r']) {
        return Err(invalid("title must be one line"));
    }
    let yaml = serde_yaml::to_string(&Value::String(titel.to_string()))
        .map_err(|e| invalid(e.to_string()))?;
    Ok((yaml.trim_end().to_string(), titel.to_string()))
}

fn fach_datei(vault: &Vault, fach_id: &str) -> Result<PathBuf> {
    uebersicht::fach_verzeichnis(vault, fach_id)?
        .map(|d| d.join("fach.md"))
        .ok_or_else(|| invalid(format!("no subject with id {fach_id}")))
}

/// The `.md` files in `<subject folder>/<unterordner>/` of every subject, sorted.
fn dateien(vault: &Vault, unterordner: &str) -> Result<Vec<PathBuf>> {
    let faecher = vault.path("faecher");
    let dirs = match std::fs::read_dir(&faecher) {
        Ok(d) => d,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(&faecher)(e)),
    };
    let mut fach_dirs: Vec<PathBuf> = dirs.filter_map(|e| e.ok().map(|e| e.path())).collect();
    fach_dirs.sort();
    let mut out = Vec::new();
    for dir in fach_dirs {
        out.extend(md_dateien(&dir.join(unterordner)));
    }
    Ok(out)
}

fn md_dateien(dir: &Path) -> Vec<PathBuf> {
    let Ok(files) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = files
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "md"))
        .collect();
    files.sort();
    files
}

/// The file of an object of a subject, found by the `id` in its frontmatter, never by the
/// file name: the slug in the name may be outdated after a rename.
fn objekt_datei(vault: &Vault, unterordner: &str, id: &str, wort: &str) -> Result<PathBuf> {
    for path in dateien(vault, unterordner)? {
        if let Ok(doc) = frontmatter::read(&path) {
            if doc.get_str("id").map(str::trim) == Some(id) {
                return Ok(path);
            }
        }
    }
    Err(invalid(format!("no {wort} with id {id}")))
}

fn thema_datei(vault: &Vault, thema_id: &str) -> Result<PathBuf> {
    objekt_datei(vault, "themen", thema_id, "topic")
}

/// Sets the exam date of a subject (`datum`), or removes it with `None`.
pub fn setze_pruefungsdatum(vault: &Vault, fach_id: &str, datum: Option<NaiveDate>) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let text = datum.map(|d| d.format("%Y-%m-%d").to_string());
    let wert = text.map(|t| (t.clone(), Value::String(t)));
    setze_fach(vault, &path, &[("datum", wert)], true, false)
}

/// Sets the day learning starts for this subject (`start`), or removes it with `None`.
pub fn setze_lernbeginn(vault: &Vault, fach_id: &str, datum: Option<NaiveDate>) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let text = datum.map(|d| d.format("%Y-%m-%d").to_string());
    let wert = text.map(|t| (t.clone(), Value::String(t)));
    setze_fach(vault, &path, &[("start", wert)], true, false)
}

/// Sets the priority of a subject (`prio`), or removes it with `None`. It is a setting of the
/// learner, so it also works on an imported subject: the import never writes `fach.md`.
pub fn setze_prio(vault: &Vault, fach_id: &str, prio: Option<Prio>) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let wert = prio.map(|p| {
        (
            p.as_str().to_string(),
            Value::String(p.as_str().to_string()),
        )
    });
    setze_fach(vault, &path, &[("prio", wert)], false, false)
}

/// Sets the colour of a subject (`farbe`, `#rrggbb`, 0.8.20); `None` removes the line.
pub fn setze_farbe(vault: &Vault, fach_id: &str, farbe: Option<&str>) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    // Quoted: an unquoted `#` starts a YAML comment.
    let wert = farbe.map(|f| {
        let f = f.trim().to_lowercase();
        (format!("'{f}'"), Value::String(f))
    });
    setze_fach(vault, &path, &[("farbe", wert)], false, false)
}

/// A value as one line of YAML. JSON is YAML, and on one line the edit stays a single line in
/// the file, however the value was written before.
fn eine_zeile(wert: &serde_json::Value) -> Result<(String, Value)> {
    let yaml = serde_json::to_string(wert).map_err(|e| invalid(e.to_string()))?;
    let wert = serde_yaml::from_str(&yaml).map_err(|e| invalid(e.to_string()))?;
    Ok((yaml, wert))
}

fn eine_textzeile(text: &str) -> Result<Option<String>> {
    if text.contains(['\n', '\r']) {
        return Err(invalid("text must be one line"));
    }
    Ok(Some(text.trim().to_string()).filter(|t| !t.is_empty()))
}

/// Sets the first examiner of a subject (`prof`); empty removes the line.
pub fn setze_pruefer(vault: &Vault, fach_id: &str, name: &str) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let wert = if name.trim().is_empty() {
        None
    } else {
        let (yaml, name) = titel_yaml(name)?;
        Some((yaml, Value::String(name)))
    };
    setze_fach(vault, &path, &[("prof", wert)], true, true)
}

/// Sets what may be used in the exam (`formelsammlung`); neither mode nor text removes the line.
pub fn setze_hilfsmittel(vault: &Vault, fach_id: &str, h: &Hilfsmittel) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let modus = h.modus.as_deref().map(str::trim).filter(|m| !m.is_empty());
    if modus.is_some_and(|m| !MODI.contains(&m)) {
        return Err(invalid(format!("unknown mode {modus:?}")));
    }
    let text = eine_textzeile(h.text.as_deref().unwrap_or_default())?;
    let mut wert = serde_json::Map::new();
    if let Some(m) = modus {
        wert.insert("modus".into(), m.into());
    }
    if let Some(t) = text {
        wert.insert("text".into(), t.into());
    }
    let zeile = if wert.is_empty() {
        None
    } else {
        Some(eine_zeile(&wert.into())?)
    };
    setze_fach(vault, &path, &[("formelsammlung", zeile)], true, true)
}

/// Sets whether a calculator is allowed in the exam (`taschenrechner`, 0.8.20); `None` removes it.
pub fn setze_taschenrechner(vault: &Vault, fach_id: &str, erlaubt: Option<bool>) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let wert = erlaubt.map(|b| (b.to_string(), Value::Bool(b)));
    setze_fach(vault, &path, &[("taschenrechner", wert)], true, false)
}

/// Sets whether tasks from exercise sheets of a subject are to understand or to master
/// (`uebung_zweck`, 0.8.21); `None` removes it. A setting of the learner, so it also works on
/// an imported subject, like `prio`.
pub fn setze_uebung_zweck(
    vault: &Vault,
    fach_id: &str,
    zweck: Option<fachformat::Zweck>,
) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let wert = zweck.map(|z| (z.name().to_string(), Value::from(z.name())));
    setze_fach(vault, &path, &[("uebung_zweck", wert)], false, false)
}

/// Sets whose notation solutions of a subject use (`notation`, 0.8.21); `None` removes it.
pub fn setze_notation(
    vault: &Vault,
    fach_id: &str,
    notation: Option<fachformat::Schreibweise>,
) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let wert = notation.map(|n| (n.name().to_string(), Value::from(n.name())));
    setze_fach(vault, &path, &[("notation", wert)], false, false)
}

/// Sets the form of the exam (`form`, 0.8.20) on one line; an empty form removes it.
pub fn setze_form(vault: &Vault, fach_id: &str, form: &Form) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let form = Form {
        art: form
            .art
            .as_deref()
            .map(str::trim)
            .filter(|a| !a.is_empty())
            .map(str::to_string),
        text: eine_textzeile(form.text.as_deref().unwrap_or_default())?,
        ..form.clone()
    };
    let zeile = if form == Form::default() {
        None
    } else {
        Some(eine_zeile(&serde_json::to_value(&form)?)?)
    };
    setze_fach(vault, &path, &[("form", zeile)], true, true)
}

/// Sets the further exam dates of a subject (`termine`), sorted; an empty list removes the line.
pub fn setze_termine(vault: &Vault, fach_id: &str, termine: &[Termin]) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let mut sortiert: Vec<&Termin> = termine.iter().collect();
    sortiert.sort_by_key(|t| t.datum);
    let mut liste = Vec::new();
    for t in sortiert {
        let mut eintrag = serde_json::Map::new();
        eintrag.insert(
            "datum".into(),
            t.datum.format("%Y-%m-%d").to_string().into(),
        );
        if let Some(text) = eine_textzeile(t.text.as_deref().unwrap_or_default())? {
            eintrag.insert("text".into(), text.into());
        }
        liste.push(serde_json::Value::Object(eintrag));
    }
    let zeile = if liste.is_empty() {
        None
    } else {
        Some(eine_zeile(&liste.into())?)
    };
    setze_fach(vault, &path, &[("termine", zeile)], true, true)
}

/// Renames a subject (`titel` in `fach.md`). The folder keeps its name; the id decides.
pub fn benenne_fach_um(vault: &Vault, fach_id: &str, titel: &str) -> Result<()> {
    let path = fach_datei(vault, fach_id)?;
    let (yaml, titel) = titel_yaml(titel)?;
    setze_fach(
        vault,
        &path,
        &[("titel", Some((yaml, Value::String(titel))))],
        true,
        false,
    )
}

/// Renames a topic (`titel` in its file).
pub fn benenne_thema_um(vault: &Vault, thema_id: &str, titel: &str) -> Result<()> {
    let path = thema_datei(vault, thema_id)?;
    let (yaml, titel) = titel_yaml(titel)?;
    setze_zeile(&path, "titel", Some((&yaml, Value::String(titel))))
}

/// Renames a lesson (`titel` in its file). The file keeps its name; the id decides.
pub fn benenne_lektion_um(vault: &Vault, lektion_id: &str, titel: &str) -> Result<()> {
    let path = objekt_datei(vault, "lektionen", lektion_id, "lesson")?;
    let (yaml, titel) = titel_yaml(titel)?;
    setze_zeile(&path, "titel", Some((&yaml, Value::String(titel))))
}

/// Keys that order topics inside a chapter (FORMAT.md, "thema": `kapitel`, `knr`, `nr`).
const POSITION: [&str; 2] = ["knr", "nr"];

/// Sort key of a topic as the overview computes it; missing values sort last.
fn sortierung(doc: &Document) -> [f64; 3] {
    ["kapitel", POSITION[0], POSITION[1]].map(|key| {
        doc.meta
            .get(key)
            .and_then(uebersicht::zahl)
            .unwrap_or(f64::INFINITY)
    })
}

/// A frontmatter value as one line of YAML, so it can move to another file as it reads.
fn wert_yaml(wert: &Value) -> Result<(String, Value)> {
    let yaml = serde_yaml::to_string(wert).map_err(|e| invalid(e.to_string()))?;
    let yaml = yaml.trim_end();
    if yaml.contains('\n') {
        return Err(invalid("position is not a single value"));
    }
    Ok((yaml.to_string(), wert.clone()))
}

/// Swaps the places of two topics of the same chapter: they exchange their `knr` and `nr`
/// lines, which also keeps the numbering ("2.1", "2.2") in order. One atomic write per file;
/// if the second fails, the first is put back.
pub fn tausche_themen(vault: &Vault, a: &str, b: &str) -> Result<()> {
    if a == b {
        return Err(invalid("a topic cannot swap with itself"));
    }
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    let pa = thema_datei(vault, a)?;
    let pb = thema_datei(vault, b)?;
    if pa.parent() != pb.parent() {
        return Err(invalid("the topics belong to different subjects"));
    }
    let da = frontmatter::read(&pa)?;
    let db = frontmatter::read(&pb)?;
    let (sa, sb) = (sortierung(&da), sortierung(&db));
    let gleich = |x: &[f64], y: &[f64]| x.iter().zip(y).all(|(x, y)| x.total_cmp(y).is_eq());
    if !gleich(&sa[..1], &sb[..1]) {
        return Err(invalid("the topics are in different chapters"));
    }
    if gleich(&sa[1..], &sb[1..]) {
        // Equal (or missing) numbers: the title decides, and swapping changes nothing.
        return Err(invalid(
            "the topics share their position (knr, nr), so their titles decide the order",
        ));
    }
    let mut zu_a: Vec<Aenderung> = Vec::new();
    let mut zu_b: Vec<Aenderung> = Vec::new();
    for key in POSITION {
        let (va, vb) = (da.meta.get(key), db.meta.get(key));
        if va == vb {
            continue;
        }
        zu_a.push((key, vb.map(wert_yaml).transpose()?));
        zu_b.push((key, va.map(wert_yaml).transpose()?));
    }
    // Both plans are checked before anything is written.
    let plaene: Vec<Plan> = [plane(&pa, &zu_a)?, plane(&pb, &zu_b)?]
        .into_iter()
        .flatten()
        .collect();
    schreibe_alle(&plaene, write_atomic)
}

/// Renames a chapter: `kapitel_titel` on every topic of the subject in that chapter. An empty
/// title removes the line, and the app shows "Kapitel n" again. All files or none change.
pub fn setze_kapitel_titel(vault: &Vault, fach_id: &str, kapitel: u32, titel: &str) -> Result<()> {
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    let dir = uebersicht::fach_verzeichnis(vault, fach_id)?
        .ok_or_else(|| invalid(format!("no subject with id {fach_id}")))?;
    let wert = if titel.trim().is_empty() {
        None
    } else {
        let (yaml, titel) = titel_yaml(titel)?;
        Some((yaml, Value::String(titel)))
    };
    let mut plaene = Vec::new();
    let mut gefunden = false;
    for path in md_dateien(&dir.join("themen")) {
        let Ok(doc) = frontmatter::read(&path) else {
            continue;
        };
        if doc.meta.get("kapitel").and_then(uebersicht::ganzzahl) != Some(kapitel) {
            continue;
        }
        gefunden = true;
        plaene.extend(plane(&path, &[("kapitel_titel", wert.clone())])?);
    }
    if !gefunden {
        return Err(invalid(format!("no topic in chapter {kapitel}")));
    }
    schreibe_alle(&plaene, write_atomic)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct F {
        _dir: tempfile::TempDir,
        vault: Vault,
    }

    fn fixture() -> F {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        F { _dir: dir, vault }
    }

    fn schreibe(f: &F, rel: &str, text: &str) -> PathBuf {
        let p = f.vault.path(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, text).unwrap();
        p
    }

    fn lies(p: &Path) -> String {
        std::fs::read_to_string(p).unwrap()
    }

    fn day(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn date_is_added_replaced_and_removed_keeping_the_rest() {
        let f = fixture();
        let p = schreibe(
            &f,
            "faecher/F1-e4/fach.md",
            "\u{feff}---\r\nid: F1\r\ntyp: fach\r\nschema: 1\r\ntitel: E4 # Kurzname\r\n---\r\nText\r\n",
        );
        setze_pruefungsdatum(&f.vault, "F1", Some(day("2026-11-13"))).unwrap();
        assert_eq!(
            lies(&p),
            "\u{feff}---\r\nid: F1\r\ntyp: fach\r\nschema: 1\r\ntitel: E4 # Kurzname\r\ndatum: 2026-11-13\r\n---\r\nText\r\n"
        );
        setze_pruefungsdatum(&f.vault, "F1", Some(day("2026-12-01"))).unwrap();
        assert!(lies(&p).contains("datum: 2026-12-01\r\n"));
        setze_pruefungsdatum(&f.vault, "F1", None).unwrap();
        assert!(!lies(&p).contains("datum"));
        assert!(lies(&p).ends_with("titel: E4 # Kurzname\r\n---\r\nText\r\n"));
    }

    /// Testpunkt 20 (format): the colour is quoted, checked, and removable.
    #[test]
    fn colour_is_quoted_checked_and_removed() {
        let f = fixture();
        let p = schreibe(
            &f,
            "faecher/F1-t4/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: T4\n---\n",
        );
        setze_farbe(&f.vault, "F1", Some(" #3A6EA5 ")).unwrap();
        assert!(lies(&p).contains("farbe: '#3a6ea5'\n"));
        assert_eq!(
            frontmatter::read(&p).unwrap().get_str("farbe"),
            Some("#3a6ea5")
        );
        assert!(setze_farbe(&f.vault, "F1", Some("blau")).is_err());
        setze_farbe(&f.vault, "F1", None).unwrap();
        assert!(!lies(&p).contains("farbe"));
    }

    #[test]
    fn titles_are_quoted_when_yaml_needs_it() {
        let f = fixture();
        let fach = schreibe(
            &f,
            "faecher/F1-e4/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: Alt\n---\n",
        );
        let thema = schreibe(
            &f,
            "faecher/F1-e4/themen/T1-x.md",
            "---\nid: T1\ntyp: thema\nschema: 1\ntitel: 'Fermigas: kF'\nkapitel: 5\n---\nBody\n",
        );
        benenne_fach_um(&f.vault, "F1", "  E4: Festkörper  ").unwrap();
        assert_eq!(
            frontmatter::read(&fach).unwrap().get_str("titel"),
            Some("E4: Festkörper")
        );
        benenne_thema_um(&f.vault, "T1", "Fermigas").unwrap();
        assert_eq!(
            lies(&thema),
            "---\nid: T1\ntyp: thema\nschema: 1\ntitel: Fermigas\nkapitel: 5\n---\nBody\n"
        );
    }

    #[test]
    fn bad_input_and_imported_objects_are_refused() {
        let f = fixture();
        let p = schreibe(
            &f,
            "faecher/F1-e4/themen/T1-x.md",
            "---\nid: T1\ntyp: thema\nschema: 1\ntitel: X\nherkunft: lernzentrale\n---\n",
        );
        schreibe(
            &f,
            "faecher/F1-e4/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: E4\n---\n",
        );
        let vorher = lies(&p);
        assert!(benenne_thema_um(&f.vault, "T1", "Neu").is_err());
        assert_eq!(lies(&p), vorher);
        assert!(benenne_fach_um(&f.vault, "F1", "  ").is_err());
        assert!(benenne_fach_um(&f.vault, "F1", "a\nb").is_err());
        assert!(benenne_thema_um(&f.vault, "T9", "Neu").is_err());
        assert!(setze_pruefungsdatum(&f.vault, "F9", None).is_err());
    }

    #[test]
    fn a_form_the_line_edit_cannot_handle_is_left_alone() {
        let f = fixture();
        let p = schreibe(
            &f,
            "faecher/F1-e4/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: >\n  Lang\n---\n",
        );
        let vorher = lies(&p);
        // `titel: >` is found, but the folded continuation line would remain and break it.
        assert!(benenne_fach_um(&f.vault, "F1", "Neu").is_err());
        assert_eq!(lies(&p), vorher);
    }

    #[test]
    fn a_value_on_the_next_line_is_left_alone_when_setting_and_removing() {
        let f = fixture();
        // The date sits on a continuation line: replacing only `datum:` would leave the old value
        // dangling and read back as "2026-12-01 2026-11-13".
        let p = schreibe(
            &f,
            "faecher/F1-e4/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: E4\ndatum:\n  2026-11-13\n---\n",
        );
        let vorher = lies(&p);
        assert!(setze_pruefungsdatum(&f.vault, "F1", Some(day("2026-12-01"))).is_err());
        assert_eq!(lies(&p), vorher);
        assert!(setze_pruefungsdatum(&f.vault, "F1", None).is_err());
        assert_eq!(lies(&p), vorher);
    }

    #[test]
    fn other_keys_must_read_back_unchanged() {
        let f = fixture();
        // A title in a flow sequence on the next line: the edit would turn `kurz` into part of
        // a broken value, so the whole frontmatter no longer matches and nothing is written.
        let p = schreibe(
            &f,
            "faecher/F1-e4/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: [E4,\n  Festkörper]\nkurz: E4\n---\n",
        );
        let vorher = lies(&p);
        assert!(benenne_fach_um(&f.vault, "F1", "Neu").is_err());
        assert_eq!(lies(&p), vorher);
    }

    fn fach_datei_mit(f: &F, extra: &str) -> PathBuf {
        schreibe(
            f,
            "faecher/F1-e4/fach.md",
            &format!("---\nid: F1\ntyp: fach\nschema: 1\ntitel: E4 # Kurz\n{extra}---\nText\n"),
        )
    }

    fn angaben(p: &Path) -> crate::angaben::FachAngaben {
        crate::angaben::lies(&frontmatter::read(p).unwrap()).unwrap()
    }

    #[test]
    fn the_examiner_is_set_and_removed_in_its_line() {
        let f = fixture();
        let p = fach_datei_mit(&f, "");
        setze_pruefer(&f.vault, "F1", " Beispiel ").unwrap();
        assert!(lies(&p).contains("titel: E4 # Kurz\nprof: Beispiel\n---\nText\n"));
        setze_pruefer(&f.vault, "F1", "Muster: Teil 2").unwrap();
        assert_eq!(angaben(&p).prof.as_deref(), Some("Muster: Teil 2"));
        setze_pruefer(&f.vault, "F1", "").unwrap();
        assert!(!lies(&p).contains("prof"));
        assert!(setze_pruefer(&f.vault, "F1", "a\nb").is_err());
    }

    #[test]
    fn a_list_of_examiners_written_by_hand_is_replaced_whole() {
        let f = fixture();
        let p = fach_datei_mit(&f, "prof:\n- A\n- B\nects: 9\n");
        setze_pruefer(&f.vault, "F1", "C").unwrap();
        assert!(lies(&p).contains("prof: C\nects: 9\n"));
    }

    #[test]
    fn aids_are_written_as_the_format_has_them() {
        let f = fixture();
        let p = fach_datei_mit(
            &f,
            "formelsammlung:\n  modus: unklar\n  text: alt\nects: 9\n",
        );
        let h = Hilfsmittel {
            modus: Some("eigene".into()),
            text: Some(" A4 handschriftlich: \"Zettel\", Taschenrechner ".into()),
        };
        setze_hilfsmittel(&f.vault, "F1", &h).unwrap();
        let gelesen = angaben(&p).hilfsmittel.unwrap();
        assert_eq!(gelesen.modus.as_deref(), Some("eigene"));
        assert_eq!(
            gelesen.text.as_deref(),
            Some("A4 handschriftlich: \"Zettel\", Taschenrechner")
        );
        assert!(lies(&p).contains("ects: 9\n"));

        let nur_text = Hilfsmittel {
            modus: None,
            text: Some("Buch".into()),
        };
        setze_hilfsmittel(&f.vault, "F1", &nur_text).unwrap();
        assert_eq!(angaben(&p).hilfsmittel.unwrap().modus, None);

        let leer = Hilfsmittel {
            modus: None,
            text: None,
        };
        setze_hilfsmittel(&f.vault, "F1", &leer).unwrap();
        assert!(!lies(&p).contains("formelsammlung"));
    }

    #[test]
    fn aids_with_an_unknown_mode_or_two_lines_are_refused() {
        let f = fixture();
        let p = fach_datei_mit(&f, "");
        let vorher = lies(&p);
        let h = |m: &str, t: &str| Hilfsmittel {
            modus: Some(m.into()),
            text: Some(t.into()),
        };
        assert!(setze_hilfsmittel(&f.vault, "F1", &h("alles", "x")).is_err());
        assert!(setze_hilfsmittel(&f.vault, "F1", &h("keine", "a\nb")).is_err());
        assert_eq!(lies(&p), vorher);
    }

    #[test]
    fn further_dates_are_sorted_and_read_back() {
        let f = fixture();
        let p = fach_datei_mit(&f, "");
        let t = |d: &str, text: Option<&str>| Termin {
            datum: day(d),
            text: text.map(str::to_string),
        };
        setze_termine(
            &f.vault,
            "F1",
            &[t("2027-03-01", None), t("2027-01-20", Some("2. Antritt"))],
        )
        .unwrap();
        let a = angaben(&p);
        assert_eq!(a.termine[0], t("2027-01-20", Some("2. Antritt")));
        assert_eq!(a.termine[1], t("2027-03-01", None));
        setze_termine(&f.vault, "F1", &[t("2027-03-01", None)]).unwrap();
        assert_eq!(angaben(&p).termine.len(), 1);
        setze_termine(&f.vault, "F1", &[]).unwrap();
        assert!(!lies(&p).contains("termine"));
    }

    fn reihenfolge(f: &F) -> Vec<(String, Option<String>)> {
        uebersicht::themen_des_fachs(&f.vault, "F1")
            .unwrap()
            .unwrap()
            .into_iter()
            .map(|t| (t.id, t.nr))
            .collect()
    }

    fn fach(f: &F) {
        schreibe(
            f,
            "faecher/F1-e4/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: E4\n---\n",
        );
    }

    #[test]
    fn a_lesson_is_renamed_in_place_and_keeps_its_file_name() {
        let f = fixture();
        let p = schreibe(
            &f,
            "faecher/F1-e4/lektionen/L1-alter-titel.md",
            "---\r\nid: L1\r\ntyp: lektion\r\nschema: 1\r\ntitel: Alter Titel # Kurz\r\nfach: F1\r\n---\r\n## Schritt {#s-a}\r\nText\r\n",
        );
        benenne_lektion_um(&f.vault, "L1", "Neuer Titel: mit Doppelpunkt").unwrap();
        assert_eq!(
            lies(&p),
            "---\r\nid: L1\r\ntyp: lektion\r\nschema: 1\r\ntitel: 'Neuer Titel: mit Doppelpunkt'\r\nfach: F1\r\n---\r\n## Schritt {#s-a}\r\nText\r\n"
        );
        let namen: Vec<_> = std::fs::read_dir(p.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(namen, ["L1-alter-titel.md"]);

        let imp = schreibe(
            &f,
            "faecher/F1-e4/lektionen/L2-x.md",
            "---\nid: L2\ntyp: lektion\nschema: 1\ntitel: X\nherkunft: lernzentrale:e4/ueb/1\n---\n",
        );
        let vorher = lies(&imp);
        assert!(benenne_lektion_um(&f.vault, "L2", "Neu").is_err());
        assert_eq!(lies(&imp), vorher);
        assert!(benenne_lektion_um(&f.vault, "L9", "Neu").is_err());
    }

    #[test]
    fn swapping_exchanges_only_the_position_lines() {
        let f = fixture();
        fach(&f);
        let a_text = "---\nid: T1\ntyp: thema\nschema: 1\ntitel: Gitter # Kommentar\nkapitel: 2\nknr: 1\nnr: 1\n---\nA\n";
        let b_text = "---\nid: T2\ntyp: thema\nschema: 1\ntitel: Basis\nkapitel: 2\nnr: '1.10'\nquellen: [x]\n---\nB\n";
        let a = schreibe(&f, "faecher/F1-e4/themen/T1-gitter.md", a_text);
        let b = schreibe(&f, "faecher/F1-e4/themen/T2-basis.md", b_text);
        schreibe(
            &f,
            "faecher/F1-e4/themen/T3-anderes.md",
            "---\nid: T3\ntyp: thema\nschema: 1\ntitel: Anderes\nkapitel: 1\nnr: 1\n---\n",
        );
        assert_eq!(
            reihenfolge(&f),
            [
                ("T3".into(), Some("1".into())),
                ("T1".into(), Some("1".into())),
                ("T2".into(), Some("1.10".into()))
            ]
        );

        tausche_themen(&f.vault, "T1", "T2").unwrap();
        // `knr` moves from T1 to T2 (removed in one, added in the other), `nr` is exchanged;
        // every other byte stays, including the comment and the flow list.
        assert_eq!(
            lies(&a),
            "---\nid: T1\ntyp: thema\nschema: 1\ntitel: Gitter # Kommentar\nkapitel: 2\nnr: '1.10'\n---\nA\n"
        );
        assert_eq!(
            lies(&b),
            "---\nid: T2\ntyp: thema\nschema: 1\ntitel: Basis\nkapitel: 2\nnr: 1\nquellen: [x]\nknr: 1\n---\nB\n"
        );
        assert_eq!(
            reihenfolge(&f),
            [
                ("T3".into(), Some("1".into())),
                ("T2".into(), Some("1".into())),
                ("T1".into(), Some("1.10".into()))
            ]
        );
        assert!(a.is_file() && b.is_file());

        tausche_themen(&f.vault, "T2", "T1").unwrap();
        assert_eq!(reihenfolge(&f)[1].0, "T1");
        assert!(lies(&a).contains("knr: 1\n") && !lies(&b).contains("knr"));
    }

    #[test]
    fn swapping_is_refused_when_it_cannot_change_the_order() {
        let f = fixture();
        fach(&f);
        schreibe(
            &f,
            "faecher/F2-ana/fach.md",
            "---\nid: F2\ntyp: fach\nschema: 1\ntitel: Ana\n---\n",
        );
        let thema = |rel: &str, id: &str, extra: &str| {
            schreibe(
                &f,
                rel,
                &format!("---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {id}\n{extra}---\n"),
            )
        };
        let pfade = [
            thema("faecher/F1-e4/themen/T1.md", "T1", "kapitel: 1\nnr: 1\n"),
            thema("faecher/F1-e4/themen/T2.md", "T2", "kapitel: 2\nnr: 2\n"),
            thema("faecher/F1-e4/themen/T3.md", "T3", "kapitel: 1\n"),
            thema("faecher/F1-e4/themen/T4.md", "T4", "kapitel: '1'\n"),
            thema("faecher/F2-ana/themen/T5.md", "T5", "kapitel: 1\nnr: 2\n"),
            thema(
                "faecher/F1-e4/themen/T6.md",
                "T6",
                "kapitel: 1\nnr: 3\nherkunft: lernzentrale\n",
            ),
        ];
        let vorher: Vec<String> = pfade.iter().map(|p| lies(p)).collect();
        assert!(tausche_themen(&f.vault, "T1", "T2").is_err(), "chapters");
        assert!(tausche_themen(&f.vault, "T3", "T4").is_err(), "no numbers");
        assert!(tausche_themen(&f.vault, "T1", "T5").is_err(), "subjects");
        assert!(tausche_themen(&f.vault, "T1", "T1").is_err(), "itself");
        assert!(tausche_themen(&f.vault, "T1", "T9").is_err(), "unknown");
        // T1 could be written, T6 not: both plans are checked first, so T1 stays as it was.
        assert!(tausche_themen(&f.vault, "T1", "T6").is_err(), "imported");
        let nachher: Vec<String> = pfade.iter().map(|p| lies(p)).collect();
        assert_eq!(nachher, vorher);
    }

    #[test]
    fn a_failed_second_write_puts_the_first_file_back() {
        let f = fixture();
        let a = schreibe(&f, "a.md", "---\nid: A\nnr: 1\n---\n");
        let b = schreibe(&f, "b.md", "---\nid: B\nnr: 2\n---\n");
        let plaene: Vec<Plan> = [(&a, 2u64), (&b, 1u64)]
            .into_iter()
            .map(|(p, nr)| {
                let wert = Some((nr.to_string(), Value::Number(nr.into())));
                plane(p, &[("nr", wert)]).unwrap().unwrap()
            })
            .collect();
        let mut zaehler = 0;
        let r = schreibe_alle(&plaene, |p, bytes| {
            zaehler += 1;
            if zaehler == 2 {
                return Err(invalid("disk full"));
            }
            write_atomic(p, bytes)
        });
        assert!(r.is_err());
        assert_eq!(lies(&a), "---\nid: A\nnr: 1\n---\n");
        assert_eq!(lies(&b), "---\nid: B\nnr: 2\n---\n");
    }

    #[test]
    fn a_chapter_title_is_set_on_every_topic_of_the_chapter() {
        let f = fixture();
        fach(&f);
        let t1 = schreibe(
            &f,
            "faecher/F1-e4/themen/T1.md",
            "---\nid: T1\ntyp: thema\nschema: 1\ntitel: A\nkapitel: 2\nkapitel_titel: Alt\nnr: 1\n---\nA\n",
        );
        let t2 = schreibe(
            &f,
            "faecher/F1-e4/themen/T2.md",
            "---\nid: T2\ntyp: thema\nschema: 1\ntitel: B\nkapitel: '2'\n---\n",
        );
        let t3 = schreibe(
            &f,
            "faecher/F1-e4/themen/T3.md",
            "---\nid: T3\ntyp: thema\nschema: 1\ntitel: C\nkapitel: 1\nkapitel_titel: Bleibt\n---\n",
        );
        let t3_vorher = lies(&t3);
        setze_kapitel_titel(&f.vault, "F1", 2, " Gitterschwingungen ").unwrap();
        assert_eq!(
            lies(&t1),
            "---\nid: T1\ntyp: thema\nschema: 1\ntitel: A\nkapitel: 2\nkapitel_titel: Gitterschwingungen\nnr: 1\n---\nA\n"
        );
        assert_eq!(
            lies(&t2),
            "---\nid: T2\ntyp: thema\nschema: 1\ntitel: B\nkapitel: '2'\nkapitel_titel: Gitterschwingungen\n---\n"
        );
        assert_eq!(lies(&t3), t3_vorher);

        setze_kapitel_titel(&f.vault, "F1", 2, "").unwrap();
        assert!(!lies(&t1).contains("kapitel_titel") && !lies(&t2).contains("kapitel_titel"));
        assert!(setze_kapitel_titel(&f.vault, "F1", 7, "X").is_err());
        assert!(setze_kapitel_titel(&f.vault, "F9", 2, "X").is_err());

        // One imported topic in the chapter: no file of the chapter changes.
        let t4 = schreibe(
            &f,
            "faecher/F1-e4/themen/T4.md",
            "---\nid: T4\ntyp: thema\nschema: 1\ntitel: D\nkapitel: 2\nherkunft: x\n---\n",
        );
        let vorher = [lies(&t1), lies(&t2), lies(&t4)];
        assert!(setze_kapitel_titel(&f.vault, "F1", 2, "Neu").is_err());
        assert_eq!([lies(&t1), lies(&t2), lies(&t4)], vorher);
    }

    #[test]
    fn subject_edits_with_real_ulid_succeed_even_without_a_device_name() {
        let f = fixture();
        // No device name set: writing fach.md must still succeed even if logging fails.
        let id = crate::Id::new().to_string();
        let p = schreibe(
            &f,
            &format!("faecher/{id}-optik/fach.md"),
            &format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        );
        setze_pruefungsdatum(&f.vault, &id, Some(day("2027-02-01"))).unwrap();
        setze_pruefer(&f.vault, &id, "Prof. Beispiel").unwrap();
        setze_prio(&f.vault, &id, Some(Prio::Hoch)).unwrap();
        let text = lies(&p);
        assert!(text.contains("datum: 2027-02-01"));
        assert!(text.contains("prof: Prof. Beispiel"));
        assert!(text.contains("prio: hoch"));
    }

    #[test]
    fn removing_unhandled_key_format_fails_instead_of_silent_noop() {
        let text = "---\nid: F1\ntyp: fach\nschema: 1\ntitel: Optik\nprof : Alt\n---\n";
        let res = aendere_text(Path::new("fach.md"), text, &[("prof", None)], true, false);
        assert!(
            res.is_err(),
            "expected error when `prof : Alt` was not removed"
        );
    }
}
