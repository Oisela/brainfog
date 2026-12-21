//! What the user says about a Cortex when he sets it up (NO6, `docs/format/cortex.md`): kind,
//! main script, examiner, form, aids, depth, files that count, past exams. One file per Cortex in
//! `cortexe/`; planning and tutor only read it. Weights and proposals are computed, never stored.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_yaml::Value;

use crate::dateien::{self, Datei, Schalter};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::{Id, Vault};

pub const ORDNER: &str = "cortexe";
pub const TYP: &str = "cortex";
pub const ARTEN: [&str; 3] = ["fach", "projekt", "forschung"];
pub const FORMEN: [&str; 3] = ["schriftlich", "muendlich", "beides"];
pub const HILFSMITTEL: [&str; 3] = ["taschenrechner", "cheatsheet", "formelsammlung"];
pub const TIEFEN: [&str; 3] = ["auswendig", "herleiten", "nachschauen"];
pub const VON: [&str; 3] = ["gleich", "anders", "unbekannt"];
/// Longest one-line text (examiner, remark), as for a file's origin.
const ZEILE_MAX: usize = 120;
/// Short single-line description for exam style or prior knowledge (CX1).
const TEXT_MAX: usize = 240;

/// One past exam of a Cortex, as he confirmed or corrected it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "CortexAltpruefung.ts",
        rename = "CortexAltpruefung"
    )
)]
pub struct Altpruefung {
    pub datei: Id,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jahr: Option<i32>,
    /// One of [`VON`]: same examiner as now, another, or unknown.
    #[serde(default = "unbekannt")]
    pub von: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruefer: Option<String>,
    /// Only these tasks (numbers as text); empty means all.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aufgaben: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anmerkung: Option<String>,
}

fn unbekannt() -> String {
    "unbekannt".into()
}

/// The answers of the set-up. Exam fields are dropped for `projekt` and `forschung`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "CortexAngaben.ts", rename = "CortexAngaben")
)]
pub struct Angaben {
    /// One of [`ARTEN`].
    pub art: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hauptskriptum: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruefer: Option<String>,
    /// One of [`FORMEN`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub form: Option<String>,
    /// How the exam is structured (CX1), e.g. calculations vs. proofs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruefungsstil: Option<String>,
    /// Out of [`HILFSMITTEL`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hilfsmittel: Vec<String>,
    /// One of [`TIEFEN`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tiefe: Option<String>,
    /// Prior knowledge the learner brings into this Cortex (CX1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vorwissen: Option<String>,
    /// Folder names of other Cortices linked to this one (CX1).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub verknuepft: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub relevant: Vec<Id>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub altpruefungen: Vec<Altpruefung>,
    /// Subject-specific math/physics context for deterministic step checking (#2348).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mathe_kontext: Option<MatheKontext>,
}

impl Default for Angaben {
    fn default() -> Self {
        Angaben {
            art: "fach".into(),
            hauptskriptum: None,
            pruefer: None,
            form: None,
            pruefungsstil: None,
            hilfsmittel: Vec::new(),
            tiefe: None,
            vorwissen: None,
            verknuepft: Vec::new(),
            relevant: Vec::new(),
            altpruefungen: Vec::new(),
            mathe_kontext: None,
        }
    }
}

const FELDER: [&str; 12] = [
    "art",
    "hauptskriptum",
    "pruefer",
    "form",
    "pruefungsstil",
    "hilfsmittel",
    "tiefe",
    "vorwissen",
    "verknuepft",
    "relevant",
    "altpruefungen",
    "mathe_kontext",
];

/// A stored Cortex: its file's ID, where it is and what he said.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Cortex.ts"))]
pub struct Cortex {
    pub id: Id,
    pub datei_vault: Id,
    pub ordner: String,
    pub angaben: Angaben,
}

fn abgelehnt(m: impl Into<String>) -> Error {
    Error::Rejected(m.into())
}

fn zeile_bis(t: Option<String>, max: usize, was: &str) -> Result<Option<String>> {
    let t = t.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
    match t {
        Some(t) if t.contains('\n') || t.chars().count() > max => Err(abgelehnt(format!(
            "{was}: eine Zeile mit höchstens {max} Zeichen"
        ))),
        t => Ok(t),
    }
}

fn zeile(t: Option<String>, was: &str) -> Result<Option<String>> {
    zeile_bis(t, ZEILE_MAX, was)
}

fn eins_von(t: &Option<String>, erlaubt: &[&str], was: &str) -> Result<()> {
    match t {
        Some(x) if !erlaubt.contains(&x.as_str()) => Err(abgelehnt(format!(
            "{was} {x:?} gibt es nicht, erlaubt: {}",
            erlaubt.join(", ")
        ))),
        _ => Ok(()),
    }
}

/// Checks and cleans the answers: unknown values are refused, exam fields go for non-subjects.
pub fn bereinigt(mut a: Angaben) -> Result<Angaben> {
    eins_von(&Some(a.art.clone()), &ARTEN, "Art")?;
    eins_von(&a.form, &FORMEN, "Form")?;
    eins_von(&a.tiefe, &TIEFEN, "Tiefe")?;
    for h in &a.hilfsmittel {
        eins_von(&Some(h.clone()), &HILFSMITTEL, "Hilfsmittel")?;
    }
    a.hilfsmittel.sort();
    a.hilfsmittel.dedup();
    a.relevant.dedup();
    a.pruefer = zeile(a.pruefer, "Prüfer")?;
    a.pruefungsstil = zeile_bis(a.pruefungsstil, TEXT_MAX, "Prüfungsstil")?;
    a.vorwissen = zeile_bis(a.vorwissen, TEXT_MAX, "Vorwissen")?;
    let mut verknuepft = Vec::with_capacity(a.verknuepft.len());
    for v in a.verknuepft {
        if let Some(name) = zeile(Some(v), "Verknüpfter Cortex")? {
            if name.contains('/') || name.contains('\\') {
                return Err(abgelehnt(
                    "Verknüpfter Cortex: nur der Ordnername ohne Schrägstrich",
                ));
            }
            verknuepft.push(name);
        }
    }
    verknuepft.sort();
    verknuepft.dedup();
    a.verknuepft = verknuepft;
    for p in &mut a.altpruefungen {
        eins_von(&Some(p.von.clone()), &VON, "Von wem")?;
        p.pruefer = zeile(p.pruefer.take(), "Prüfer der Altprüfung")?;
        p.anmerkung = zeile(p.anmerkung.take(), "Anmerkung")?;
        p.aufgaben.retain(|n| !n.trim().is_empty());
    }
    if a.art != "fach" {
        a.pruefer = None;
        a.form = None;
        a.pruefungsstil = None;
        a.hilfsmittel.clear();
        a.altpruefungen.clear();
    }
    if let Some(mk) = &mut a.mathe_kontext {
        mk.notations_delta = crate::skript_cache::bereinige_notations_delta(&mk.notations_delta)?;
    }
    Ok(a)
}

fn dateien_im_ordner(v: &Vault) -> Result<Vec<PathBuf>> {
    let dir = v.path(ORDNER);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).map_err(io(&dir))? {
        let p = e.map_err(io(&dir))?.path();
        if p.extension().is_some_and(|x| x == "md") {
            out.push(p);
        }
    }
    out.sort();
    Ok(out)
}

fn aus_doc(doc: &Document) -> Option<(Id, Id, String, Angaben)> {
    if doc.get_str("typ") != Some(TYP) {
        return None;
    }
    let id = doc.id()?;
    let vault = doc.get_str("datei_vault")?.parse().ok()?;
    let ordner = doc.get_str("ordner")?.to_string();
    let mut m = serde_yaml::Mapping::new();
    for k in FELDER {
        if let Some(x) = doc.meta.get(k) {
            m.insert(k.into(), x.clone());
        }
    }
    // A hand-edited file with a broken field still names its folder; the answers fall back.
    let angaben = serde_yaml::from_value(Value::Mapping(m)).unwrap_or_default();
    Some((id, vault, ordner, angaben))
}

fn finde(v: &Vault, vault: Id, ordner: &str) -> Result<Option<(PathBuf, Document, Cortex)>> {
    for p in dateien_im_ordner(v)? {
        // One unreadable file must not hide the others.
        let Ok(doc) = frontmatter::read(&p) else {
            continue;
        };
        if let Some((id, dv, o, angaben)) = aus_doc(&doc) {
            if dv == vault && o == ordner {
                let c = Cortex {
                    id,
                    datei_vault: dv,
                    ordner: o,
                    angaben,
                };
                return Ok(Some((p, doc, c)));
            }
        }
    }
    Ok(None)
}

/// The stored answers of the Cortex `ordner`, if he ever set it up.
pub fn lesen(v: &Vault, vault: Id, ordner: &str) -> Result<Option<Cortex>> {
    Ok(finde(v, vault, ordner)?.map(|(_, _, c)| c))
}

/// Every stored Cortex, in any Datei-Vault.
pub fn alle(v: &Vault) -> Result<Vec<Cortex>> {
    let mut out = Vec::new();
    for p in dateien_im_ordner(v)? {
        let Ok(doc) = frontmatter::read(&p) else {
            continue;
        };
        if let Some((id, datei_vault, ordner, angaben)) = aus_doc(&doc) {
            out.push(Cortex {
                id,
                datei_vault,
                ordner,
                angaben,
            });
        }
    }
    Ok(out)
}

/// Turns the Cortex switch on if needed and writes the answers (new file, or over the old one
/// keeping its ID and unknown fields).
pub fn einrichten(v: &Vault, vault: Id, ordner: &str, angaben: Angaben) -> Result<Cortex> {
    let mut angaben = bereinigt(angaben)?;
    angaben.verknuepft.retain(|c| c != ordner);
    if !dateien::schalter(v, vault, ordner)?.cortex {
        dateien::schalter_setzen(v, vault, ordner, Schalter::Cortex, true)?;
    }
    let (pfad, mut doc, id) = match finde(v, vault, ordner)? {
        Some((p, d, c)) => (p, d, c.id),
        None => {
            let id = Id::new();
            let mut d = Document::new(id, TYP, ordner);
            d.set("datei_vault", vault.to_string());
            d.set("ordner", ordner);
            let name = format!("{id}-{}.md", crate::slug::slug(ordner));
            (v.path(ORDNER).join(name), d, id)
        }
    };
    for k in FELDER {
        doc.meta.remove(k);
    }
    let werte = serde_yaml::to_value(&angaben).map_err(|e| abgelehnt(e.to_string()))?;
    if let Value::Mapping(m) = werte {
        doc.meta.extend(m);
    }
    if let Some(dir) = pfad.parent() {
        std::fs::create_dir_all(dir).map_err(io(dir))?;
    }
    frontmatter::write(&pfad, &doc)?;
    Ok(Cortex {
        id,
        datei_vault: vault,
        ordner: ordner.to_string(),
        angaben,
    })
}

/// Updates only `mathe_kontext.notations_delta` of an active Cortex while preserving all other
/// answers and math context fields. Explicit `mathe_kontext.notations_delta` values take
/// precedence over auto-extracted script-cache deltas. Refuses missing or disabled Cortices so it
/// never turns the Cortex switch back on silently.
pub fn notations_delta_setzen(
    v: &Vault,
    vault: Id,
    ordner: &str,
    zeilen: &[String],
) -> Result<Vec<String>> {
    let sauber = crate::skript_cache::bereinige_notations_delta(zeilen)?;
    if !dateien::schalter(v, vault, ordner)?.cortex {
        return Err(abgelehnt(format!("Kein aktiver Cortex für `{ordner}`.")));
    }
    let mut angaben = lesen(v, vault, ordner)?
        .ok_or_else(|| abgelehnt(format!("Kein aktiver Cortex für `{ordner}`.")))?
        .angaben;
    let mk = angaben.mathe_kontext.get_or_insert_default();
    mk.notations_delta = sauber.clone();
    einrichten(v, vault, ordner, angaben)?;
    Ok(sauber)
}

/// Syncs an explicit notation correction from the subject view into `mathe_kontext.notations_delta`
/// on every enabled Cortex whose Prio-1 main script resolves to `quelle`, so the correction always
/// takes precedence over an older Cortex-level delta. Returns how many Cortices were updated.
pub fn sync_notations_delta_fuer_hauptskriptum(
    v: &Vault,
    quelle: &str,
    zeilen: &[String],
) -> Result<usize> {
    let sauber = crate::skript_cache::bereinige_notations_delta(zeilen)?;
    let ziel = quelle.trim();
    let mut aktualisiert = 0usize;
    for c in alle(v)? {
        if !dateien::schalter(v, c.datei_vault, &c.ordner).is_ok_and(|s| s.cortex) {
            continue;
        }
        let fach = crate::bretter::protokoll::fach_des_cortex(v, &c.ordner)?;
        if hauptskriptum_pfad(v, fach, Some(&c.ordner))?.as_deref() == Some(ziel) {
            let mut angaben = c.angaben;
            let mk = angaben.mathe_kontext.get_or_insert_default();
            mk.notations_delta = sauber.clone();
            einrichten(v, c.datei_vault, &c.ordner, angaben)?;
            aktualisiert += 1;
        }
    }
    Ok(aktualisiert)
}

/// Takes the Cortex away: only the switch. Its answers, its files and the learning state stay.
pub fn entfernen(v: &Vault, vault: Id, ordner: &str) -> Result<()> {
    dateien::schalter_setzen(v, vault, ordner, Schalter::Cortex, false)
}

/// Where a folder stands: a Cortex itself, inside one, or able to become one (top level only).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "CortexLage.ts", rename = "CortexLage")
)]
pub struct Lage {
    pub ist_cortex: bool,
    /// The Cortex the folder lies in, when it is a subfolder of one.
    pub in_cortex: Option<String>,
    pub kann_cortex: bool,
}

pub fn lage(v: &Vault, vault: Id, ordner: &str) -> Result<Lage> {
    let cortexe = dateien::cortexe(v, vault)?;
    let oben = ordner.split('/').next().unwrap_or_default();
    let ist_cortex = !ordner.contains('/') && cortexe.iter().any(|c| c == ordner);
    let in_cortex =
        (ordner.contains('/') && cortexe.iter().any(|c| c == oben)).then(|| oben.to_string());
    Ok(Lage {
        ist_cortex,
        in_cortex,
        kann_cortex: !ordner.is_empty() && !ordner.contains('/') && !ist_cortex,
    })
}

/// Year and examiner of a past exam from its file name. The header follows once the file's text
/// is read (piece 7).
pub fn erkenne_altpruefung(name: &str) -> (Option<i32>, Option<String>) {
    let stamm = Path::new(name)
        .file_stem()
        .map_or(name.to_string(), |s| s.to_string_lossy().into_owned());
    let woerter: Vec<&str> = stamm
        .split(|c: char| !c.is_alphanumeric() && c != '.')
        .filter(|w| !w.is_empty())
        .collect();
    let mut jahr = None;
    for (i, w) in woerter.iter().enumerate() {
        let klein = w.to_lowercase();
        // A term marker glued to its year: "WS23", "SoSe2022".
        let ziffern = ["wise", "sose", "ws", "ss"]
            .iter()
            .find_map(|p| klein.strip_prefix(p))
            .filter(|r| !r.is_empty() && r.chars().all(|c| c.is_ascii_digit()));
        let ziffern = ziffern.or_else(|| {
            // "WS 23", "SS 2022": the marker on its own, the number after it.
            let vorher = i.checked_sub(1).map(|j| woerter[j].to_lowercase());
            let markiert =
                vorher.is_some_and(|x| ["ws", "ss", "wise", "sose"].contains(&x.as_str()));
            (w.chars().all(|c| c.is_ascii_digit()) && (w.len() == 4 || markiert && w.len() == 2))
                .then_some(&w[..])
        });
        if let Some(z) = ziffern {
            let n: i32 = match z.len() {
                2 => 2000 + z.parse::<i32>().unwrap_or(0),
                4 => z.parse().unwrap_or(0),
                _ => continue,
            };
            if (1980..=2100).contains(&n) {
                jahr = Some(n);
                break;
            }
        }
    }
    let pruefer = woerter
        .iter()
        .position(|w| w.trim_end_matches('.').eq_ignore_ascii_case("prof"))
        .and_then(|i| woerter.get(i + 1))
        .filter(|w| w.chars().next().is_some_and(char::is_alphabetic))
        .map(|w| w.trim_end_matches('.').to_string());
    (jahr, pruefer)
}

/// How much a past exam counts: same examiner before another, new before old. Never stored.
pub fn gewicht(a: &Altpruefung, jetzt: i32) -> f64 {
    let von = match a.von.as_str() {
        "gleich" => 1.0,
        "anders" => 0.3,
        _ => 0.6,
    };
    let alter = a.jahr.map_or(3, |j| (jetzt - j).max(0));
    von / (1.0 + f64::from(alter) / 3.0)
}

/// The past exams, heaviest first.
pub fn nach_gewicht(a: &[Altpruefung], jetzt: i32) -> Vec<Altpruefung> {
    let mut out = a.to_vec();
    out.sort_by(|x, y| gewicht(y, jetzt).total_cmp(&gewicht(x, jetzt)));
    out
}

/// One file of the folder with what the look-through made of it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "CortexDatei.ts", rename = "CortexDatei")
)]
pub struct DurchDatei {
    pub kennung: Id,
    pub pfad: String,
    pub art: String,
}

/// What the look-through proposes; the window shows it, he corrects it, `einrichten` stores it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "CortexDurchsicht.ts", rename = "CortexDurchsicht")
)]
pub struct Durchsicht {
    pub dateien: Vec<DurchDatei>,
    pub angaben: Angaben,
    /// Whether the answers are the stored ones (set up before) or a fresh proposal.
    pub gespeichert: bool,
    /// Exam files skipped because they could not be read.
    pub hinweise: Vec<String>,
    /// Other active Cortices that can be linked to this one (CX1).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub andere_cortexe: Vec<String>,
}

const ZAEHLT: [&str; 3] = ["skript", "uebungsblatt", "altpruefung"];

/// Local PDFs of held-back exams (`unberuehrt`, via [`crate::steuerung::zurueckgehaltene_pdfs`])
/// and hints for exam files or folders that could not be read: one bad hand edit must not stop
/// the look-through, and he should know that a held-back exam might hide in it.
fn zurueckgehalten(v: &Vault) -> Result<(BTreeSet<String>, Vec<String>)> {
    let (faecher, _) = crate::objekte::list(v, crate::objekte::Typ::Fach)?;
    let mut hinweise = Vec::new();
    for f in faecher {
        let Some(dir) = f.path.parent() else { continue };
        let (_, kaputt) = match crate::altpruefung::lade_fach(dir) {
            Ok(g) => g,
            Err(e) => {
                // Only the path inside the vault: the hint is shown and must not reveal the device.
                // The error text carries the full path too, so the root is cut from it as well.
                let rel = dir.strip_prefix(v.root()).unwrap_or(dir);
                let grund = ohne_wurzel(&e.to_string(), v.root());
                hinweise.push(format!(
                    "Prüfungen in {} nicht lesbar: {grund}",
                    rel.display()
                ));
                continue;
            }
        };
        for (pfad, grund) in kaputt {
            let name = pfad
                .file_name()
                .map_or(String::new(), |n| n.to_string_lossy().into_owned());
            hinweise.push(format!("Prüfung {name} übersprungen: {grund}"));
        }
    }
    Ok((crate::steuerung::zurueckgehaltene_pdfs(v)?, hinweise))
}

/// Cuts the vault root out of an error text. The text is no path, so `Path::strip_prefix` cannot
/// do it; both separators are cut because Windows writes `\` and the root may end either way.
fn ohne_wurzel(text: &str, root: &std::path::Path) -> String {
    let r = root.display().to_string();
    text.replace(&format!("{r}/"), "")
        .replace(&format!("{r}\\"), "")
        .replace(&r, "")
}

/// Reads the folder by rules (kind from the file name or the filing, year and examiner of past
/// exams) and proposes main script and relevant files. Stored answers win; without them the
/// matching subject's `fach.md` gives examiner, form, aids and main script (taking over old
/// subjects, writing nothing).
pub fn durchsehen(v: &Vault, vault: Id, ordner: &str) -> Result<Durchsicht> {
    let cortexe = dateien::cortexe(v, vault)?;
    let mut andere_cortexe: Vec<String> = cortexe
        .iter()
        .filter(|c| c.as_str() != ordner)
        .cloned()
        .collect();
    andere_cortexe.sort();
    andere_cortexe.dedup();
    let refs: Vec<&str> = cortexe.iter().map(String::as_str).collect();
    let praefix = format!("{ordner}/");
    let (gesperrt, hinweise) = zurueckgehalten(v)?;
    let dateien: Vec<DurchDatei> = dateien::dateien(v, vault)?
        .into_iter()
        .filter(|d: &Datei| {
            d.da && d.pfad.starts_with(&praefix)
                && !crate::steuerung::pdf_verdeckt(&gesperrt, &d.pfad)
        })
        .map(|d| {
            let art = d
                .art
                .clone()
                .unwrap_or_else(|| dateien::vorschlagen(&d.pfad, &refs).0.to_string());
            DurchDatei {
                kennung: d.kennung,
                pfad: d.pfad,
                art,
            }
        })
        .collect();
    if let Some(c) = lesen(v, vault, ordner)? {
        let mut angaben = c.angaben;
        // Held back after it was set up: it leaves the answers shown, the file stays untouched.
        let da = |id: &Id| dateien.iter().any(|d| d.kennung == *id);
        angaben.altpruefungen.retain(|p| da(&p.datei));
        angaben.relevant.retain(da);
        angaben.hauptskriptum = angaben.hauptskriptum.filter(da);
        return Ok(Durchsicht {
            dateien,
            angaben,
            gespeichert: true,
            hinweise,
            andere_cortexe,
        });
    }
    let name = |d: &DurchDatei| dateien::gefaltet(d.pfad.rsplit('/').next().unwrap_or_default());
    let skripte: Vec<&DurchDatei> = dateien.iter().filter(|d| d.art == "skript").collect();
    let mut a = Angaben {
        hauptskriptum: skripte
            .iter()
            .find(|d| name(d).contains("skript") || name(d).contains("script"))
            .or(skripte.first())
            .map(|d| d.kennung),
        relevant: dateien
            .iter()
            .filter(|d| ZAEHLT.contains(&d.art.as_str()))
            .map(|d| d.kennung)
            .collect(),
        altpruefungen: dateien
            .iter()
            .filter(|d| d.art == "altpruefung")
            .map(|d| {
                let (jahr, pruefer) =
                    erkenne_altpruefung(d.pfad.rsplit('/').next().unwrap_or_default());
                Altpruefung {
                    datei: d.kennung,
                    jahr,
                    von: unbekannt(),
                    pruefer,
                    aufgaben: Vec::new(),
                    anmerkung: None,
                }
            })
            .collect(),
        ..Angaben::default()
    };
    aus_fach(v, ordner, &dateien, &mut a)?;
    for p in &mut a.altpruefungen {
        if let (Some(jetzt), Some(alt)) = (&a.pruefer, &p.pruefer) {
            p.von = if dateien::gefaltet(alt).contains(&dateien::gefaltet(jetzt))
                || dateien::gefaltet(jetzt).contains(&dateien::gefaltet(alt))
            {
                "gleich".into()
            } else {
                "anders".into()
            };
        }
    }
    Ok(Durchsicht {
        dateien,
        angaben: a,
        gespeichert: false,
        hinweise,
        andere_cortexe,
    })
}

/// Guided onboarding status of a Cortex folder (CX1): whether it was set up, which key fields
/// are still open, and how many persistent learning rules exist for it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OnboardingStand {
    pub ordner: String,
    pub eingerichtet: bool,
    pub offen: Vec<&'static str>,
    pub angaben: Angaben,
    pub andere_cortexe: Vec<String>,
    pub lernregeln_anzahl: usize,
}

/// Summarises what is already known and what is still open for guided Cortex onboarding (CX1).
pub fn onboarding_stand(v: &Vault, vault: Id, ordner: &str) -> Result<OnboardingStand> {
    let durch = durchsehen(v, vault, ordner)?;
    let mut offen = Vec::new();
    if durch.angaben.hauptskriptum.is_none() {
        offen.push("hauptskriptum");
    }
    if durch.angaben.art == "fach" && durch.angaben.pruefungsstil.is_none() {
        offen.push("pruefungsstil");
    }
    if durch.angaben.vorwissen.is_none() {
        offen.push("vorwissen");
    }
    if !durch.andere_cortexe.is_empty() && durch.angaben.verknuepft.is_empty() {
        offen.push("verknuepft");
    }
    let lernregeln_anzahl = crate::lehrhinweise::regeln_laden(v, ordner)?.len();
    Ok(OnboardingStand {
        ordner: ordner.to_string(),
        eingerichtet: durch.gespeichert,
        offen,
        angaben: durch.angaben,
        andere_cortexe: durch.andere_cortexe,
        lernregeln_anzahl,
    })
}

/// Old subjects kept their exam details in `fach.md`; the proposal starts from them.
fn aus_fach(v: &Vault, ordner: &str, dateien: &[DurchDatei], a: &mut Angaben) -> Result<()> {
    let Some(fach) = crate::bretter::protokoll::fach_des_cortex(v, ordner)? else {
        return Ok(());
    };
    let Some(f) = crate::objekte::find(v, fach)? else {
        return Ok(());
    };
    let Some(alt) = crate::angaben::lies(&f.doc) else {
        return Ok(());
    };
    a.pruefer = alt
        .prof
        .map(|p| p.split(',').next().unwrap_or_default().trim().to_string());
    a.form = alt.form.and_then(|f| f.art);
    if alt.taschenrechner == Some(true) {
        a.hilfsmittel.push("taschenrechner".into());
    }
    match alt.hilfsmittel.and_then(|h| h.modus).as_deref() {
        Some("gestellt") => a.hilfsmittel.push("formelsammlung".into()),
        Some("eigene") => a.hilfsmittel.push("cheatsheet".into()),
        _ => {}
    }
    if let Some(haupt) = f.doc.get_str("hauptskriptum") {
        let datei = dateien::gefaltet(haupt.rsplit('/').next().unwrap_or(haupt));
        if let Some(d) = dateien
            .iter()
            .find(|d| dateien::gefaltet(d.pfad.rsplit('/').next().unwrap_or_default()) == datei)
        {
            a.hauptskriptum = Some(d.kennung);
        }
    }
    Ok(())
}

/// The answers as finished text for the tutor: he follows them, he does not work them out.
pub fn fuer_tutor(c: &Cortex, name: impl Fn(Id) -> Option<String>, jetzt: i32) -> String {
    let a = &c.angaben;
    let art = match a.art.as_str() {
        "projekt" => "ein Projekt ohne Prüfung",
        "forschung" => "eine Research Area ohne Prüfung",
        _ => "ein Fach mit Prüfung",
    };
    let mut t = format!("Cortex „{}“ ist {art}.\n", c.ordner);
    if let Some(p) = &a.pruefer {
        t.push_str(&format!("Prüfer: {p}.\n"));
    }
    if let Some(f) = &a.form {
        let f = match f.as_str() {
            "muendlich" => "mündlich",
            "beides" => "schriftlich und mündlich",
            _ => "schriftlich",
        };
        t.push_str(&format!("Die Prüfung ist {f}.\n"));
    }
    if let Some(s) = &a.pruefungsstil {
        t.push_str(&format!("Prüfungsstil: {s}.\n"));
    }
    if a.hilfsmittel.iter().any(|h| h == "taschenrechner") {
        t.push_str("Taschenrechner erlaubt: kein Kopfrechnen verlangen.\n");
    }
    if a.hilfsmittel
        .iter()
        .any(|h| h == "formelsammlung" || h == "cheatsheet")
    {
        t.push_str("Formelsammlung oder Cheat Sheet erlaubt: keine Formeln auswendig abfragen.\n");
    }
    if let Some(x) = &a.tiefe {
        let x = match x.as_str() {
            "auswendig" => "auswendig können",
            "nachschauen" => "nur nachschauen können",
            _ => "verstehen und herleiten",
        };
        t.push_str(&format!("Er muss es {x}.\n"));
    }
    if let Some(v) = &a.vorwissen {
        t.push_str(&format!("Vorwissen: {v}.\n"));
    }
    if let Some(h) = a.hauptskriptum.and_then(&name) {
        t.push_str(&format!(
            "Hauptskriptum: {h}. Schreibweise und Formeln danach richten.\n"
        ));
    }
    if let Some(mk) = &a.mathe_kontext {
        if !mk.notations_delta.is_empty() {
            t.push_str("Notations-Delta (Abweichungen vom Standard):\n");
            for z in &mk.notations_delta {
                t.push_str(&format!("- {z}\n"));
            }
        }
    }
    if !a.verknuepft.is_empty() {
        t.push_str(&format!(
            "Verknüpfte Cortices: {}.\n",
            a.verknuepft.join(", ")
        ));
    }
    if !a.altpruefungen.is_empty() {
        t.push_str("Altprüfungen, die wichtigste zuerst:\n");
        for p in nach_gewicht(&a.altpruefungen, jetzt) {
            let von = match p.von.as_str() {
                "gleich" => "gleicher Prof",
                "anders" => "anderer Prof",
                _ => "Prof unbekannt",
            };
            let mut z = format!(
                "- {} ({}, {von})",
                name(p.datei).unwrap_or_else(|| p.datei.to_string()),
                p.jahr.map_or("Jahr unbekannt".into(), |j| j.to_string())
            );
            if !p.aufgaben.is_empty() {
                z.push_str(&format!(", nur Aufgaben {}", p.aufgaben.join(", ")));
            }
            if let Some(m) = &p.anmerkung {
                z.push_str(&format!(": {m}"));
            }
            t.push_str(&z);
            t.push('\n');
        }
    }
    t
}

/// Resolves the Prio-1 main script path: `fach.md` via `quellenrang` first, then the Cortex
/// setup's `hauptskriptum` file ID.
pub(crate) fn hauptskriptum_pfad(
    v: &Vault,
    fach: Option<Id>,
    ordner: Option<&str>,
) -> Result<Option<String>> {
    if let Some(f) = fach {
        if let Some(pfad) = crate::quellenrang::hauptskriptum(v, &f.to_string())? {
            return Ok(Some(pfad));
        }
    }
    let Some(ordner) = ordner else {
        return Ok(None);
    };
    let Some(c) = alle(v)?.into_iter().find(|x| x.ordner == ordner) else {
        return Ok(None);
    };
    let liste = dateien::dateien(v, c.datei_vault).unwrap_or_default();
    hauptskriptum_aus_eintrag(&c, &liste).map(Ok).transpose()
}

fn hauptskriptum_aus_eintrag(c: &Cortex, liste: &[Datei]) -> Option<String> {
    c.angaben
        .hauptskriptum
        .and_then(|id| liste.iter().find(|d| d.kennung == id))
        .map(|d| d.pfad.clone())
}

fn skript_cache_text(
    v: &Vault,
    ordner: &str,
    gesperrt: &BTreeSet<String>,
    hat_eigenes_delta: bool,
) -> Result<String> {
    let fach = crate::bretter::protokoll::fach_des_cortex(v, ordner)?;
    let haupt_pfad = hauptskriptum_pfad(v, fach, Some(ordner))?
        .filter(|p| !crate::steuerung::pdf_verdeckt(gesperrt, p));
    let mut text = String::new();
    if let Some(pfad) = haupt_pfad {
        if let Ok(Some(cache)) = crate::skript_cache::lesen_aktuell(v, &pfad) {
            // Explicit `mathe_kontext.notations_delta` takes precedence over the auto-extracted
            // script-cache delta (subject-view corrections sync into both).
            if !hat_eigenes_delta && !cache.notations_delta.is_empty() {
                text.push_str("Notations-Delta (Abweichungen vom Standard):\n");
                for z in &cache.notations_delta {
                    text.push_str(&format!("- {z}\n"));
                }
            }
            if !cache.toc.is_empty() {
                text.push_str(
                    "Inhaltsverzeichnis (kompakt, PDF-Seiten; gezielt laden mit `pdf_seiten`):\n",
                );
                text.push_str(&crate::skript_cache::toc_kompakt(&cache.toc));
            }
            if !cache.formeln.is_empty() {
                text.push_str("Formel- & Satz-Register (kompakt):\n");
                text.push_str(&crate::skript_cache::formeln_kurz(
                    &cache.formeln,
                    crate::skript_cache::TUTOR_FORMELN_MAX_BYTES,
                ));
            }
        }
    }
    Ok(text)
}

/// Compact PC1 script context (notation delta, TOC with `pdf_seiten` hint, formula register) for
/// live tutor turns on an enabled Cortex. Held-back PDFs and stale caches are omitted.
pub fn skript_hinweis_fuer_tutor(v: &Vault, ordner: &str) -> Result<Option<String>> {
    let Some(c) = alle(v)?.into_iter().find(|c| c.ordner == ordner) else {
        return Ok(None);
    };
    if !dateien::schalter(v, c.datei_vault, &c.ordner).is_ok_and(|s| s.cortex) {
        return Ok(None);
    }
    let (gesperrt, _) = zurueckgehalten(v)?;
    let mut text = String::new();
    let mut hat_eigenes_delta = false;
    if let Some(mk) = &c.angaben.mathe_kontext {
        if !mk.notations_delta.is_empty() {
            hat_eigenes_delta = true;
            text.push_str("Notations-Delta (Abweichungen vom Standard):\n");
            for z in &mk.notations_delta {
                text.push_str(&format!("- {z}\n"));
            }
        }
    }
    text.push_str(&skript_cache_text(v, ordner, &gesperrt, hat_eigenes_delta)?);
    Ok((!text.is_empty()).then_some(text))
}

/// The tutor's text for the Cortex named `ordner` in any Datei-Vault, including its persistent
/// learning rules (CX1); `None` without answers and without rules, or when the Cortex was taken
/// away. Files of held-back exams are never named.
pub fn fuer_tutor_nach_name(v: &Vault, ordner: &str) -> Result<Option<String>> {
    let regeln = crate::lehrhinweise::regeln_fuer_tutor(v, ordner);
    let Some(mut c) = alle(v)?.into_iter().find(|c| c.ordner == ordner) else {
        return Ok(regeln);
    };
    if !dateien::schalter(v, c.datei_vault, &c.ordner).is_ok_and(|s| s.cortex) {
        return Ok(None);
    }
    let (gesperrt, hinweise) = zurueckgehalten(v)?;
    // An unreadable exam file might be a held-back one: name no past exam until all are readable.
    if !hinweise.is_empty() {
        c.angaben.altpruefungen.clear();
    }
    let liste: Vec<Datei> = dateien::dateien(v, c.datei_vault)
        .unwrap_or_default()
        .into_iter()
        .filter(|d| !crate::steuerung::pdf_verdeckt(&gesperrt, &d.pfad))
        .collect();
    let da = |id: &Id| liste.iter().any(|d| d.kennung == *id);
    c.angaben.altpruefungen.retain(|p| da(&p.datei));
    c.angaben.hauptskriptum = c.angaben.hauptskriptum.filter(da);
    let name = |id: Id| {
        liste
            .iter()
            .find(|d| d.kennung == id)
            .map(|d| d.pfad.rsplit('/').next().unwrap_or_default().to_string())
    };
    let jetzt = chrono::Datelike::year(&chrono::Local::now().date_naive());
    let mut text = fuer_tutor(&c, name, jetzt);
    let hat_eigenes_delta = c
        .angaben
        .mathe_kontext
        .as_ref()
        .is_some_and(|mk| !mk.notations_delta.is_empty());
    text.push_str(&skript_cache_text(v, ordner, &gesperrt, hat_eigenes_delta)?);
    if let Some(brief) = crate::sitzung_steckbrief::klartext_fuer_tutor(v, Some(ordner)) {
        text.push_str(&brief);
        text.push('\n');
    }
    if let Some(r) = regeln {
        text.push_str(&r);
    }
    Ok(Some(text))
}

pub mod frage;
pub use frage::{
    frage, CortexFrage, KnotenKurz, KurzzeitStand, LangzeitStand, KURZZEIT_TAGE, MAX_GERADE_GEUEBT,
    MAX_HAENGER,
};

pub mod mathe;
pub use mathe::{Dimension, Einheitensystem, MatheKontext, SymbolBedeutung};

#[cfg(test)]
mod tests;
