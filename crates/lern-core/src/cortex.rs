//! What the user says about a Cortex when he sets it up (NO6, `docs/format/cortex.md`): kind,
//! main script, examiner, form, aids, depth, files that count, past exams. One file per Cortex in
//! `cortexe/`; planning and tutor only read it. Weights and proposals are computed, never stored.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_yaml::Value;

use crate::dateien::{self, Datei, Schalter};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::uebersicht::Prio;
use crate::{Id, Vault};

pub const ORDNER: &str = "cortexe";
pub const TYP: &str = "cortex";
pub const ARTEN: [&str; 3] = ["fach", "projekt", "forschung"];
pub const FORMEN: [&str; 3] = ["schriftlich", "muendlich", "beides"];
pub const HILFSMITTEL: [&str; 5] = [
    "nichts",
    "taschenrechner",
    "cheatsheet",
    "formelsammlung",
    "skript",
];
pub const QUELLEN_ROLLEN: [&str; 4] = ["hauptskriptum", "zweitskript", "loesung_zu", "ignorieren"];
pub const TIEFEN: [&str; 3] = ["auswendig", "herleiten", "nachschauen"];
pub const VON: [&str; 3] = ["gleich", "anders", "unbekannt"];
/// Longest one-line text (examiner, remark), as for a file's origin.
const ZEILE_MAX: usize = 120;
/// Short single-line description for exam style or prior knowledge (CX1).
const TEXT_MAX: usize = 240;

/// One entry in a Cortex's binding notation table (WF6, #2725).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "CortexNotationsEintrag.ts",
        rename = "CortexNotationsEintrag"
    )
)]
pub struct NotationsEintrag {
    pub symbol: String,
    pub bedeutung: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub einheit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub standard_abweichung: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quelle: Option<String>,
}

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
    /// Secondary scripts, books or slides used to supplement the main script (WF6).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub zweitskript: Vec<Id>,
    /// Solution files mapped to their exercise sheet file ID (`loesung_id -> blatt_id`, WF6).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub loesung_zu: BTreeMap<Id, Id>,
    /// Files explicitly archived / ignored for learning (WF6).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ignorieren: Vec<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruefer: Option<String>,
    /// One of [`FORMEN`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub form: Option<String>,
    /// Exam duration in minutes (WF6).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dauer_min: Option<u32>,
    /// Exam date as ISO `YYYY-MM-DD` (WF6).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub termin: Option<String>,
    /// Grade thresholds for grades 1..4 in percent, strictly descending (WF6).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notenschluessel: Option<Vec<f64>>,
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
    /// Past exam file IDs strictly saved (`aufgespart`) for real mock exams (WF6).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aufgespart: Vec<Id>,
    /// Binding symbol/unit notation table for this Cortex (WF6).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notation: Vec<NotationsEintrag>,
    /// True while the onboarding wizard autosaved a partial draft (WF6).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub entwurf: bool,
    /// Subject-specific math/physics context for deterministic step checking (#2348).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mathe_kontext: Option<MatheKontext>,
    /// Explicit file priorities (`hoch`, `mittel`, `niedrig`) keyed by file ID.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub prioritaeten: BTreeMap<Id, Prio>,
}

impl Angaben {
    /// Whether the given file ID is marked as saved (`aufgespart`) for mock exams.
    pub fn ist_aufgespart(&self, datei: Id) -> bool {
        self.aufgespart.contains(&datei)
    }

    /// Sets or clears the `aufgespart` lock for a past exam file ID.
    pub fn aufgespart_setzen(&mut self, datei: Id, wert: bool) {
        if wert {
            if !self.aufgespart.contains(&datei) {
                self.aufgespart.push(datei);
            }
        } else {
            self.aufgespart.retain(|id| *id != datei);
        }
    }
}

impl Default for Angaben {
    fn default() -> Self {
        Angaben {
            art: "fach".into(),
            hauptskriptum: None,
            zweitskript: Vec::new(),
            loesung_zu: BTreeMap::new(),
            ignorieren: Vec::new(),
            pruefer: None,
            form: None,
            dauer_min: None,
            termin: None,
            notenschluessel: None,
            pruefungsstil: None,
            hilfsmittel: Vec::new(),
            tiefe: None,
            vorwissen: None,
            verknuepft: Vec::new(),
            relevant: Vec::new(),
            altpruefungen: Vec::new(),
            aufgespart: Vec::new(),
            notation: Vec::new(),
            entwurf: false,
            mathe_kontext: None,
            prioritaeten: BTreeMap::new(),
        }
    }
}

const FELDER: [&str; 22] = [
    "art",
    "hauptskriptum",
    "zweitskript",
    "loesung_zu",
    "ignorieren",
    "pruefer",
    "form",
    "dauer_min",
    "termin",
    "notenschluessel",
    "pruefungsstil",
    "hilfsmittel",
    "tiefe",
    "vorwissen",
    "verknuepft",
    "relevant",
    "altpruefungen",
    "aufgespart",
    "notation",
    "entwurf",
    "mathe_kontext",
    "prioritaeten",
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
    if a.hilfsmittel.len() > 1 && a.hilfsmittel.iter().any(|h| h == "nichts") {
        return Err(abgelehnt(
            "Hilfsmittel: `nichts` kann nicht mit anderen Hilfsmitteln kombiniert werden",
        ));
    }
    if let Some(m) = a.dauer_min {
        if m == 0 || m > 600 {
            return Err(abgelehnt("Prüfungsdauer: ganze Minuten zwischen 1 und 600"));
        }
    }
    a.termin = match zeile(a.termin, "Prüfungstermin")? {
        Some(t) => {
            chrono::NaiveDate::parse_from_str(&t, "%Y-%m-%d").map_err(|_| {
                abgelehnt(format!(
                    "Prüfungstermin {t:?}: bitte als Datum YYYY-MM-DD angeben"
                ))
            })?;
            Some(t)
        }
        None => None,
    };
    if let Some(schluessel) = &a.notenschluessel {
        let gueltig = schluessel.len() == 4
            && schluessel
                .iter()
                .all(|w| w.is_finite() && (0.0..=100.0).contains(w))
            && schluessel.windows(2).all(|p| p[0] > p[1]);
        if !gueltig {
            return Err(abgelehnt(
                "Notenschlüssel: genau 4 streng absteigende Prozentwerte (Note 1 bis 4) zwischen 0 und 100",
            ));
        }
    }
    a.relevant.dedup();
    a.zweitskript.dedup();
    a.ignorieren.dedup();
    a.aufgespart.dedup();
    if let Some(haupt) = a.hauptskriptum {
        a.zweitskript.retain(|id| *id != haupt);
        a.ignorieren.retain(|id| *id != haupt);
    }
    if !a.ignorieren.is_empty() {
        let ign: BTreeSet<Id> = a.ignorieren.iter().copied().collect();
        a.relevant.retain(|id| !ign.contains(id));
        a.zweitskript.retain(|id| !ign.contains(id));
    }
    a.loesung_zu.retain(|loesung, blatt| loesung != blatt);
    let mut notation = Vec::with_capacity(a.notation.len());
    let mut gesehene_symbole = BTreeSet::new();
    for e in a.notation {
        let symbol = zeile(Some(e.symbol), "Notations-Symbol")?
            .ok_or_else(|| abgelehnt("Notations-Symbol darf nicht leer sein"))?;
        let bedeutung = zeile_bis(Some(e.bedeutung), TEXT_MAX, "Notations-Bedeutung")?
            .ok_or_else(|| abgelehnt("Notations-Bedeutung darf nicht leer sein"))?;
        if gesehene_symbole.insert(symbol.clone()) {
            notation.push(NotationsEintrag {
                symbol,
                bedeutung,
                einheit: zeile(e.einheit, "Notations-Einheit")?,
                standard_abweichung: zeile(e.standard_abweichung, "Notations-Abweichung")?,
                quelle: zeile(e.quelle, "Notations-Quelle")?,
            });
        }
    }
    a.notation = notation;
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
        a.dauer_min = None;
        a.termin = None;
        a.notenschluessel = None;
        a.pruefungsstil = None;
        a.hilfsmittel.clear();
        a.altpruefungen.clear();
        a.aufgespart.clear();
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

pub(crate) fn aus_doc(doc: &Document) -> Option<(Id, Id, String, Angaben)> {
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
    let mut angaben: Angaben = serde_yaml::from_value(Value::Mapping(m)).unwrap_or_default();
    // Also honor inline `aufgespart: true` (or any non-false truthy value) on `altpruefungen`
    // YAML entries so hand-edited exam entries never silently lose their lock.
    if let Some(Value::Sequence(items)) = doc.meta.get("altpruefungen") {
        for item in items {
            let Some(map) = item.as_mapping() else {
                continue;
            };
            let gesperrt = !matches!(
                map.get("aufgespart"),
                None | Some(Value::Null) | Some(Value::Bool(false))
            );
            if gesperrt {
                if let Some(datei) = map
                    .get("datei")
                    .and_then(Value::as_str)
                    .and_then(|s| s.parse::<Id>().ok())
                {
                    angaben.aufgespart_setzen(datei, true);
                }
            }
        }
    }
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
/// keeping its ID, unknown fields, and stored file priorities).
pub fn einrichten(v: &Vault, vault: Id, ordner: &str, mut angaben: Angaben) -> Result<Cortex> {
    let bestehend = finde(v, vault, ordner)?;
    if let Some((_, _, ref alt)) = bestehend {
        // Only `datei_prioritaet_setzen` changes priorities; other callers may pass filtered
        // snapshots from `durchsehen` or a stale detail view.
        angaben.prioritaeten = alt.angaben.prioritaeten.clone();
    }
    schreibe(v, vault, ordner, angaben, bestehend)
}

fn schreibe(
    v: &Vault,
    vault: Id,
    ordner: &str,
    angaben: Angaben,
    bestehend: Option<(PathBuf, Document, Cortex)>,
) -> Result<Cortex> {
    let mut angaben = bereinigt(angaben)?;
    angaben.verknuepft.retain(|c| c != ordner);
    if !dateien::schalter(v, vault, ordner)?.cortex {
        dateien::schalter_setzen(v, vault, ordner, Schalter::Cortex, true)?;
    }
    let (pfad, mut doc, id) = match bestehend {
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

/// Saves a partial Cortex onboarding draft (`entwurf: true`) so aborting mid-wizard loses no input.
pub fn entwurf_speichern(
    v: &Vault,
    vault: Id,
    ordner: &str,
    mut angaben: Angaben,
) -> Result<Cortex> {
    angaben.entwurf = true;
    einrichten(v, vault, ordner, angaben)
}

/// Lowercased file names of all files marked `aufgespart` in any stored Cortex (`cortexe/*.md`).
/// Merged into [`crate::steuerung::zurueckgehaltene_pdfs`] so every tutor/MCP/assembler path
/// hard-blocks them in code.
pub fn aufgesparte_pdfs(v: &Vault) -> Result<BTreeSet<String>> {
    let mut gesperrt = BTreeSet::new();
    for c in alle(v)? {
        if c.angaben.aufgespart.is_empty() {
            continue;
        }
        // Not set up on this device: nothing of it lies here.
        if dateien::wurzel(v, c.datei_vault).is_err() {
            continue;
        }
        let ids: BTreeSet<Id> = c.angaben.aufgespart.iter().copied().collect();
        // Only names: `dateien` would `stat` the whole Datei-Vault, and this runs on every check.
        for d in dateien::bekannte_dateien(v, c.datei_vault).unwrap_or_default() {
            if ids.contains(&d.kennung) {
                gesperrt.insert(crate::pdf::name_von(&d.pfad).to_lowercase());
            }
        }
    }
    Ok(gesperrt)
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

/// Explicit file priorities from all active Cortices in one Datei-Vault, without walking disk.
pub fn datei_prioritaeten(v: &Vault, vault: Id) -> Result<BTreeMap<Id, Prio>> {
    let mut out = BTreeMap::new();
    for c in alle(v)? {
        if c.datei_vault != vault || c.angaben.prioritaeten.is_empty() {
            continue;
        }
        if !dateien::schalter(v, vault, &c.ordner).is_ok_and(|s| s.cortex) {
            continue;
        }
        for (datei, prio) in c.angaben.prioritaeten {
            out.insert(datei, prio);
        }
    }
    Ok(out)
}

/// Sets or clears (`None`) the priority of a single file in an active Cortex atomically.
pub fn datei_prioritaet_setzen(
    v: &Vault,
    vault: Id,
    ordner: &str,
    datei: Id,
    prio: Option<Prio>,
) -> Result<Option<Prio>> {
    let ordner = ordner.trim();
    if ordner.is_empty() || ordner.contains('/') {
        return Err(abgelehnt("Dieser Ordner ist kein aktiver Cortex."));
    }
    if !dateien::schalter(v, vault, ordner)?.cortex {
        return Err(abgelehnt(format!("Kein aktiver Cortex für `{ordner}`.")));
    }
    let praefix = format!("{ordner}/");
    let gehoert_dazu = dateien::bekannte_dateien(v, vault)?.into_iter().any(|d| {
        d.kennung == datei && (d.pfad.starts_with(&praefix) || d.cortex.as_deref() == Some(ordner))
    });
    if !gehoert_dazu {
        return Err(abgelehnt(
            "Diese Datei gehört nicht zum angegebenen Cortex.",
        ));
    }
    let bestehend = finde(v, vault, ordner)?;
    let mut angaben = match &bestehend {
        Some((_, _, c)) => c.angaben.clone(),
        // Keep the look-through proposals intact so setting one priority before setup never
        // replaces them with empty defaults.
        None => {
            let mut a = durchsehen(v, vault, ordner)?.angaben;
            a.entwurf = true;
            a
        }
    };
    match prio {
        Some(p) => {
            angaben.prioritaeten.insert(datei, p);
        }
        None => {
            angaben.prioritaeten.remove(&datei);
        }
    }
    schreibe(v, vault, ordner, angaben, bestehend)?;
    Ok(prio)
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

fn pruefung_hinweise(v: &Vault) -> Result<Vec<String>> {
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
    Ok(hinweise)
}

/// Local PDFs of held-back exams (`unberuehrt` + Cortex `aufgespart`, via
/// [`crate::steuerung::zurueckgehaltene_pdfs`]) and hints for exam files or folders that could not
/// be read: one bad hand edit must not stop the look-through, and he should know that a held-back
/// exam might hide in it.
fn zurueckgehalten(v: &Vault) -> Result<(BTreeSet<String>, Vec<String>)> {
    let hinweise = pruefung_hinweise(v)?;
    Ok((crate::steuerung::zurueckgehaltene_pdfs(v)?, hinweise))
}

/// Like [`zurueckgehalten`], but excludes Cortex-level `aufgespart` locks so the Cortex setup UI
/// (`durchsehen`, `cortex_auffrischen`) still lists them for toggling.
fn zurueckgehalten_pruefungen(v: &Vault) -> Result<(BTreeSet<String>, Vec<String>)> {
    let hinweise = pruefung_hinweise(v)?;
    Ok((
        crate::steuerung::zurueckgehaltene_pruefungs_pdfs(v)?,
        hinweise,
    ))
}

/// Cuts the vault root out of an error text. The text is no path, so `Path::strip_prefix` cannot
/// do it; both separators are cut because Windows writes `\` and the root may end either way.
fn ohne_wurzel(text: &str, root: &std::path::Path) -> String {
    let r = root.display().to_string();
    text.replace(&format!("{r}/"), "")
        .replace(&format!("{r}\\"), "")
        .replace(&r, "")
}

fn pruefer_vergleichen(aktuell: Option<&str>, alt: Option<&str>) -> String {
    if let (Some(jetzt), Some(alt)) = (aktuell, alt) {
        if dateien::gefaltet(alt).contains(&dateien::gefaltet(jetzt))
            || dateien::gefaltet(jetzt).contains(&dateien::gefaltet(alt))
        {
            return "gleich".into();
        }
        return "anders".into();
    }
    unbekannt()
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
    let (gesperrt, hinweise) = zurueckgehalten_pruefungen(v)?;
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
        angaben.zweitskript.retain(da);
        angaben.ignorieren.retain(da);
        angaben.aufgespart.retain(da);
        angaben.loesung_zu.retain(|k, v| da(k) && da(v));
        angaben.hauptskriptum = angaben.hauptskriptum.filter(da);
        angaben.prioritaeten.retain(|id, _| da(id));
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
        p.von = pruefer_vergleichen(a.pruefer.as_deref(), p.pruefer.as_deref());
    }
    Ok(Durchsicht {
        dateien,
        angaben: a,
        gespeichert: false,
        hinweise,
        andere_cortexe,
    })
}

/// Result of refreshing an existing Cortex folder (`cortex_auffrischen`, WF6).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "CortexAuffrischenErgebnis.ts",
        rename = "CortexAuffrischenErgebnis"
    )
)]
pub struct AuffrischenErgebnis {
    pub cortex: Cortex,
    pub neue_dateien: Vec<DurchDatei>,
}

/// Scans the Cortex folder for newly added files and adds them with proposed roles without
/// overwriting any manual role, `aufgespart` lock, notation, or exam setting.
pub fn cortex_auffrischen(v: &Vault, vault: Id, ordner: &str) -> Result<AuffrischenErgebnis> {
    if dateien::vaults(v)?
        .into_iter()
        .any(|d| d.id == vault && d.pfad.is_some())
    {
        dateien::einlesen_im_ordner(v, vault, ordner)?;
    }
    let bestehend = lesen(v, vault, ordner)?
        .ok_or_else(|| abgelehnt(format!("Kein Cortex für `{ordner}` eingerichtet.")))?;
    let mut angaben = bestehend.angaben.clone();

    let cortexe = dateien::cortexe(v, vault)?;
    let refs: Vec<&str> = cortexe.iter().map(String::as_str).collect();
    let praefix = format!("{ordner}/");
    let (gesperrt, _) = zurueckgehalten_pruefungen(v)?;
    let aktuelle: Vec<DurchDatei> = dateien::dateien(v, vault)?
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

    let mut bekannt = BTreeSet::new();
    if let Some(id) = angaben.hauptskriptum {
        bekannt.insert(id);
    }
    bekannt.extend(angaben.zweitskript.iter().copied());
    bekannt.extend(angaben.relevant.iter().copied());
    bekannt.extend(angaben.ignorieren.iter().copied());
    bekannt.extend(angaben.aufgespart.iter().copied());
    for (&k, &val) in &angaben.loesung_zu {
        bekannt.insert(k);
        bekannt.insert(val);
    }
    for p in &angaben.altpruefungen {
        bekannt.insert(p.datei);
    }

    let mut neue_dateien = Vec::new();
    let mut geaendert = false;
    for d in aktuelle {
        if bekannt.contains(&d.kennung) {
            continue;
        }
        match d.art.as_str() {
            "altpruefung" => {
                if angaben.art == "fach" {
                    let (jahr, pruefer) =
                        erkenne_altpruefung(d.pfad.rsplit('/').next().unwrap_or_default());
                    let von = pruefer_vergleichen(angaben.pruefer.as_deref(), pruefer.as_deref());
                    angaben.altpruefungen.push(Altpruefung {
                        datei: d.kennung,
                        jahr,
                        von,
                        pruefer,
                        aufgaben: Vec::new(),
                        anmerkung: None,
                    });
                }
                angaben.relevant.push(d.kennung);
                geaendert = true;
                neue_dateien.push(d);
            }
            "skript" => {
                if angaben.hauptskriptum.is_none() {
                    angaben.hauptskriptum = Some(d.kennung);
                } else {
                    angaben.zweitskript.push(d.kennung);
                }
                angaben.relevant.push(d.kennung);
                geaendert = true;
                neue_dateien.push(d);
            }
            "uebungsblatt" => {
                angaben.relevant.push(d.kennung);
                geaendert = true;
                neue_dateien.push(d);
            }
            _ => {}
        }
    }

    let cortex = if geaendert {
        einrichten(v, vault, ordner, angaben)?
    } else {
        bestehend
    };
    Ok(AuffrischenErgebnis {
        cortex,
        neue_dateien,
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
    if let Some(m) = a.dauer_min {
        t.push_str(&format!("Prüfungsdauer: {m} Minuten.\n"));
    }
    if let Some(termin) = &a.termin {
        t.push_str(&format!("Prüfungstermin: {termin}.\n"));
    }
    if let Some(schluessel) = &a.notenschluessel {
        let werte: Vec<String> = schluessel
            .iter()
            .map(|w| {
                if w.fract() == 0.0 {
                    format!("{}%", *w as i64)
                } else {
                    format!("{w}%")
                }
            })
            .collect();
        t.push_str(&format!(
            "Notenschlüssel (Noten 1–4): {}.\n",
            werte.join(" / ")
        ));
    }
    if let Some(s) = &a.pruefungsstil {
        t.push_str(&format!("Prüfungsstil: {s}.\n"));
    }
    if a.hilfsmittel.iter().any(|h| h == "nichts") {
        t.push_str(
            "Keine Hilfsmittel erlaubt (nur Stift und Papier): Grundformeln aktiv mit trainieren.\n",
        );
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
    if a.hilfsmittel.iter().any(|h| h == "skript") {
        t.push_str(
            "Skript / Open-Book erlaubt: Nachschlagen und Anwenden statt Auswendiglernen.\n",
        );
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
    let zweit: Vec<String> = a.zweitskript.iter().filter_map(|id| name(*id)).collect();
    if !zweit.is_empty() {
        t.push_str(&format!(
            "Zweitskripte (ergänzend): {}.\n",
            zweit.join(", ")
        ));
    }
    let loesungen: Vec<String> = a
        .loesung_zu
        .iter()
        .filter_map(|(l, b)| Some(format!("{} -> {}", name(*l)?, name(*b)?)))
        .collect();
    if !loesungen.is_empty() {
        t.push_str(&format!(
            "Lösungen zu Übungsblättern: {}.\n",
            loesungen.join(", ")
        ));
    }
    if !a.notation.is_empty() {
        t.push_str("Notationstabelle (verbindlich für Formeln und Erklärungen):\n");
        for e in &a.notation {
            let mut z = format!("- {}: {}", e.symbol, e.bedeutung);
            if let Some(u) = &e.einheit {
                z.push_str(&format!(" [Einheit: {u}]"));
            }
            if let Some(abw) = &e.standard_abweichung {
                z.push_str(&format!(" (Abweichung: {abw})"));
            }
            if let Some(q) = &e.quelle {
                z.push_str(&format!(" — Quelle: {q}"));
            }
            t.push_str(&z);
            t.push('\n');
        }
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
    let offene_alt: Vec<Altpruefung> = a
        .altpruefungen
        .iter()
        .filter(|p| !a.ist_aufgespart(p.datei))
        .cloned()
        .collect();
    if !offene_alt.is_empty() {
        t.push_str("Altprüfungen, die wichtigste zuerst:\n");
        for p in nach_gewicht(&offene_alt, jetzt) {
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
    if !a.aufgespart.is_empty() {
        t.push_str(
            "Aufgesparte Altprüfungen (STRIKT GESPERRT — niemals in Lektionen, Übungen oder Hinweisen nennen, suchen oder Aufgaben daraus verraten):\n",
        );
        for id in &a.aufgespart {
            let eintrag = name(*id).unwrap_or_else(|| id.to_string());
            t.push_str(&format!("- {eintrag}\n"));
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
