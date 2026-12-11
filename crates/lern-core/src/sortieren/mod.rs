//! File sorting core (0.9, D1): validated sorting plans, hard security & permission checks,
//! SHA-256 duplicate detection, deterministic local rules, and transactional apply + undo.
//!
//! Safety invariants enforced here:
//! - Never deletes or overwrites files (name collisions are blocked with a unique suffix proposal).
//! - Blocks path traversal (`..`, absolute paths, Windows drive prefixes, hidden parts, symlinks).
//! - Enforces folder switches (`verschieben` on source folder, `ablegen` on target folder).
//! - Preserves each file's fixed ULID (`kennung`) by delegating moves to `dateien::verschieben_mit_lauf`.
//! - Undo (`rueckgaengig`) reverses moves in reverse order and removes only newly created, now-empty folders.

pub mod regeln;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::atomic::write_json;
use crate::dateien::{self, DateiVerschobenEreignis, WAEHLBAR};
use crate::error::{io, Error, Result};
use crate::vault::LOCAL_DIR;
use crate::{Id, Vault};

pub use regeln::{
    regel_aktiv_setzen, regel_passt, regel_speichern, regeln_auswerten, regeln_laden,
    RegelAuswertung, SortierRegel,
};

/// Local plan file under `.lern/` (not tracked in Git).
pub const PLAN_DATEI: &str = "sortierplan.json";

/// Input move proposed by local rules, AI, or the MCP tool before validation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GeplanterZug {
    pub quelle: String,
    pub ziel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub art: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub herkunft: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub begruendung: Option<String>,
}

/// One validated entry in a [`Sortierplan`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SortierEintrag {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub datei: Option<Id>,
    pub quelle: String,
    pub ziel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub art: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub herkunft: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub begruendung: Option<String>,
    pub neuer_ordner: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duplikat_von: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freigabe_fehler: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kollision_vorschlag: Option<String>,
}

/// A validated sorting plan, persisted under `.lern/sortierplan.json` until applied or discarded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sortierplan {
    pub lauf_id: Id,
    pub vault: Id,
    pub erstellt_am: String,
    pub eintraege: Vec<SortierEintrag>,
}

/// Summary of an applied sorting run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnwendenErgebnis {
    pub lauf_id: Id,
    pub verschoben: usize,
    pub angelegte_ordner: Vec<String>,
}

/// Summary of an undone sorting run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RueckgaengigErgebnis {
    pub lauf_id: String,
    pub zurueckgeschoben: usize,
    pub entfernte_ordner: Vec<String>,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn ordner_von(pfad: &str) -> &str {
    pfad.rsplit_once('/').map_or("", |(o, _)| o)
}

/// Path to the local sorting plan file (`.lern/sortierplan.json`).
pub fn plan_pfad(v: &Vault) -> PathBuf {
    v.path(LOCAL_DIR).join(PLAN_DATEI)
}

/// Reads the open sorting plan from `.lern/sortierplan.json`, or `Ok(None)` if none exists.
pub fn plan_lesen(v: &Vault) -> Result<Option<Sortierplan>> {
    let pfad = plan_pfad(v);
    match std::fs::read_to_string(&pfad) {
        Ok(text) => Ok(Some(serde_json::from_str(&text)?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// Atomically writes `plan` to `.lern/sortierplan.json`.
pub fn plan_speichern(v: &Vault, plan: &Sortierplan) -> Result<()> {
    write_json(&plan_pfad(v), plan)
}

/// Removes `.lern/sortierplan.json`; missing file is not an error.
pub fn plan_loeschen(v: &Vault) -> Result<()> {
    let pfad = plan_pfad(v);
    match std::fs::remove_file(&pfad) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// Computes the lowercase hex SHA-256 hash of a file on disk using streaming reads.
pub fn sha256_datei(pfad: &Path) -> Result<String> {
    let mut file = File::open(pfad).map_err(io(pfad))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(io(pfad))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

/// Finds identical files (same SHA-256) in a Datei-Vault by grouping by size first.
/// Returns a map from each file path to the earliest (lexicographically) other path with the same content.
pub fn duplikate_finden(v: &Vault, vault: Id) -> Result<BTreeMap<String, String>> {
    let wurzel = dateien::wurzel(v, vault)?;
    let bekannte = dateien::dateien(v, vault)?;
    let mut nach_groesse: HashMap<u64, Vec<String>> = HashMap::new();
    for d in bekannte.into_iter().filter(|d| d.da) {
        let voll = wurzel.join(&d.pfad);
        if let Ok(meta) = std::fs::symlink_metadata(&voll) {
            if meta.is_file() {
                nach_groesse.entry(meta.len()).or_default().push(d.pfad);
            }
        }
    }
    let mut out = BTreeMap::new();
    for mut gruppe in nach_groesse.into_values() {
        if gruppe.len() < 2 {
            continue;
        }
        gruppe.sort();
        let mut nach_hash: HashMap<String, Vec<String>> = HashMap::new();
        for pfad in gruppe {
            let Ok(hash) = sha256_datei(&wurzel.join(&pfad)) else {
                continue;
            };
            nach_hash.entry(hash).or_default().push(pfad);
        }
        for pfade in nach_hash.into_values() {
            if pfade.len() < 2 {
                continue;
            }
            for (i, p) in pfade.iter().enumerate() {
                let anderer = if i == 0 { &pfade[1] } else { &pfade[0] };
                out.insert(p.clone(), anderer.clone());
            }
        }
    }
    Ok(out)
}

/// Proposes a unique suffixed path (`Name (2).ext`, `Name (3).ext`, ...) not in `belegt` and not on disk.
pub fn eindeutiger_zielpfad(wurzel: &Path, ziel: &str, belegt: &HashSet<String>) -> String {
    let (ordner, name) = ziel.rsplit_once('/').unwrap_or(("", ziel));
    let (stamm, endung) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, Some(e)),
        _ => (name, None),
    };
    for n in 2u32.. {
        let neu_name = match endung {
            Some(e) => format!("{stamm} ({n}).{e}"),
            None => format!("{stamm} ({n})"),
        };
        let kandidat = if ordner.is_empty() {
            neu_name
        } else {
            format!("{ordner}/{neu_name}")
        };
        if !belegt.contains(&kandidat) && wurzel.join(&kandidat).symlink_metadata().is_err() {
            return kandidat;
        }
    }
    unreachable!("u32 suffix space exhausted")
}

/// Validates a list of proposed moves against folder switches, path safety, collisions, and SHA-256
/// duplicates, producing a [`Sortierplan`] without touching any file on disk.
pub fn plan_erstellen(v: &Vault, vault: Id, zuege: &[GeplanterZug]) -> Result<Sortierplan> {
    let wurzel = dateien::wurzel(v, vault)?;
    let bekannte = dateien::dateien(v, vault)?;
    let nach_pfad: HashMap<String, Id> = bekannte
        .iter()
        .map(|d| (d.pfad.clone(), d.kennung))
        .collect();
    let mut belegt: HashSet<String> = bekannte.iter().map(|d| d.pfad.clone()).collect();
    let duplikate = duplikate_finden(v, vault)?;
    let mut gesehene_quellen: HashSet<String> = HashSet::new();

    let mut eintraege = Vec::with_capacity(zuege.len());
    for zug in zuege {
        let mut fehler: Option<String> = None;
        let mut kollision_vorschlag: Option<String> = None;
        let mut datei_id: Option<Id> = None;
        let mut neuer_ordner = false;

        if let Err(e) = dateien::pruefe_pfad(&zug.quelle) {
            fehler = Some(format!("Ungültiger Quellpfad: {e}"));
        } else if let Err(e) = dateien::pruefe_pfad(&zug.ziel) {
            fehler = Some(format!("Ungültiger Zielpfad: {e}"));
        } else if zug.quelle == zug.ziel {
            fehler = Some("Quelle und Ziel sind identisch".into());
        } else if !gesehene_quellen.insert(zug.quelle.clone()) {
            fehler = Some(format!("Quelle {:?} kommt im Plan doppelt vor", zug.quelle));
        } else {
            let quelle_voll = wurzel.join(&zug.quelle);
            let meta = std::fs::symlink_metadata(&quelle_voll);
            match meta {
                Ok(m) if m.file_type().is_symlink() => {
                    fehler = Some(format!("Quelle {:?} ist ein Symlink", zug.quelle));
                }
                Ok(m) if m.is_file() => {
                    datei_id = nach_pfad.get(&zug.quelle).copied();
                    if datei_id.is_none() {
                        fehler = Some(format!(
                            "Datei {:?} ist im Gedächtnis nicht bekannt (erst einlesen)",
                            zug.quelle
                        ));
                    }
                }
                _ => {
                    fehler = Some(format!(
                        "Quelldatei {:?} liegt nicht auf der Platte",
                        zug.quelle
                    ));
                }
            }

            let ziel_ordner = ordner_von(&zug.ziel);
            neuer_ordner = !ziel_ordner.is_empty() && !wurzel.join(ziel_ordner).is_dir();

            if fehler.is_none() {
                let quelle_ordner = ordner_von(&zug.quelle);
                let q_schalter = dateien::schalter(v, vault, quelle_ordner)?;
                let z_schalter = dateien::schalter(v, vault, ziel_ordner)?;
                if !q_schalter.verschieben {
                    fehler = Some(format!(
                        "Quellordner {:?} erlaubt kein Verschieben (Schalter `verschieben` fehlt)",
                        quelle_ordner
                    ));
                } else if !z_schalter.ablegen {
                    fehler = Some(format!(
                        "Zielordner {:?} erlaubt kein Ablegen (Schalter `ablegen` fehlt)",
                        ziel_ordner
                    ));
                }
            }

            if fehler.is_none() {
                if let Some(art) = zug.art.as_deref() {
                    if !WAEHLBAR.contains(&art) {
                        fehler = Some(format!(
                            "Unbekannte Art {art:?}, erlaubt: {}",
                            WAEHLBAR.join(", ")
                        ));
                    }
                }
            }

            if fehler.is_none() {
                let ziel_voll = wurzel.join(&zug.ziel);
                if ziel_voll.symlink_metadata().is_ok() || belegt.contains(&zug.ziel) {
                    let vorschlag = eindeutiger_zielpfad(&wurzel, &zug.ziel, &belegt);
                    fehler = Some(format!(
                        "Namenskollision am Ziel {:?} (Vorschlag: {vorschlag:?})",
                        zug.ziel
                    ));
                    kollision_vorschlag = Some(vorschlag);
                } else {
                    belegt.insert(zug.ziel.clone());
                }
            }
        }

        eintraege.push(SortierEintrag {
            datei: datei_id,
            quelle: zug.quelle.clone(),
            ziel: zug.ziel.clone(),
            art: zug.art.clone(),
            herkunft: zug.herkunft.clone(),
            begruendung: zug.begruendung.clone(),
            neuer_ordner,
            duplikat_von: duplikate.get(&zug.quelle).cloned(),
            freigabe_fehler: fehler,
            kollision_vorschlag,
        });
    }

    let erstellt_am = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    Ok(Sortierplan {
        lauf_id: Id::new(),
        vault,
        erstellt_am,
        eintraege,
    })
}

/// Creates missing ancestor directories for `ziel_ordner` (relative to `wurzel`), returning the
/// newly created relative directory paths in creation order.
fn ordner_kette_anlegen(wurzel: &Path, ziel_ordner: &str) -> Result<Vec<String>> {
    if ziel_ordner.is_empty() {
        return Ok(Vec::new());
    }
    let mut neu = Vec::new();
    let mut aktuell = String::new();
    for teil in ziel_ordner.split('/') {
        if !aktuell.is_empty() {
            aktuell.push('/');
        }
        aktuell.push_str(teil);
        let voll = wurzel.join(&aktuell);
        if !voll.exists() {
            std::fs::create_dir(&voll).map_err(io(&voll))?;
            neu.push(aktuell.clone());
        } else if !voll.is_dir() {
            return Err(abgelehnt(format!(
                "Pfad {aktuell:?} existiert bereits und ist kein Ordner"
            )));
        }
    }
    Ok(neu)
}

/// Removes directories from `ordner` (deepest first) only if they are completely empty.
fn leere_ordner_entfernen(wurzel: &Path, ordner: &[String]) -> Vec<String> {
    let mut sortiert: Vec<&String> = ordner.iter().collect();
    sortiert.sort_by(|a, b| {
        b.matches('/')
            .count()
            .cmp(&a.matches('/').count())
            .then_with(|| b.cmp(a))
    });
    let mut entfernt = Vec::new();
    for rel in sortiert {
        if dateien::pruefe_pfad(rel).is_err() {
            continue;
        }
        let voll = wurzel.join(rel);
        if voll.is_dir() && std::fs::remove_dir(&voll).is_ok() {
            entfernt.push(rel.clone());
        }
    }
    entfernt
}

/// Applies selected entries of `plan` (or all entries if `auswahl` is `None`) with a shared
/// `lauf_id`. Re-validates every entry against current disk state and folder switches before
/// moving a single file. Preserves each file's ULID `kennung`.
pub fn anwenden(
    v: &Vault,
    plan: &Sortierplan,
    auswahl: Option<&[usize]>,
) -> Result<AnwendenErgebnis> {
    let indizes: Vec<usize> = match auswahl {
        Some(list) => list.to_vec(),
        None => (0..plan.eintraege.len()).collect(),
    };
    if indizes.is_empty() {
        return Err(abgelehnt("Keine Einträge zum Anwenden ausgewählt"));
    }

    let mut ausgewaehlt = Vec::with_capacity(indizes.len());
    let mut doppelt_idx = HashSet::new();
    for idx in indizes {
        let Some(e) = plan.eintraege.get(idx) else {
            return Err(abgelehnt(format!("Ungültiger Eintrag-Index {idx}")));
        };
        if doppelt_idx.insert(idx) {
            ausgewaehlt.push(e);
        }
    }

    // Re-validate every selected entry against live disk state and folder switches.
    let wurzel = dateien::wurzel(v, plan.vault)?;
    let bekannte = dateien::dateien(v, plan.vault)?;
    let nach_pfad: HashMap<String, Id> = bekannte
        .iter()
        .map(|d| (d.pfad.clone(), d.kennung))
        .collect();
    let mut belegt: HashSet<String> = bekannte.iter().map(|d| d.pfad.clone()).collect();
    let mut quellen: HashSet<String> = HashSet::new();
    let mut vorhaben: Vec<(Id, &SortierEintrag)> = Vec::with_capacity(ausgewaehlt.len());

    for e in &ausgewaehlt {
        dateien::pruefe_pfad(&e.quelle)?;
        dateien::pruefe_pfad(&e.ziel)?;
        if e.quelle == e.ziel {
            return Err(abgelehnt(format!(
                "Quelle und Ziel sind identisch ({:?})",
                e.quelle
            )));
        }
        if !quellen.insert(e.quelle.clone()) {
            return Err(abgelehnt(format!(
                "Quelle {:?} ist mehrfach ausgewählt",
                e.quelle
            )));
        }
        let quelle_voll = wurzel.join(&e.quelle);
        let meta = std::fs::symlink_metadata(&quelle_voll).map_err(|_| {
            abgelehnt(format!(
                "Quelldatei {:?} liegt nicht auf der Platte",
                e.quelle
            ))
        })?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(abgelehnt(format!(
                "Quelle {:?} ist keine reguläre Datei",
                e.quelle
            )));
        }
        let datei_id = nach_pfad.get(&e.quelle).copied().ok_or_else(|| {
            abgelehnt(format!(
                "Datei {:?} ist im Gedächtnis nicht bekannt",
                e.quelle
            ))
        })?;
        let quelle_ordner = ordner_von(&e.quelle);
        let ziel_ordner = ordner_von(&e.ziel);
        if !dateien::schalter(v, plan.vault, quelle_ordner)?.verschieben {
            return Err(abgelehnt(format!(
                "Quellordner {quelle_ordner:?} erlaubt kein Verschieben"
            )));
        }
        if !dateien::schalter(v, plan.vault, ziel_ordner)?.ablegen {
            return Err(abgelehnt(format!(
                "Zielordner {ziel_ordner:?} erlaubt kein Ablegen"
            )));
        }
        if let Some(art) = e.art.as_deref() {
            if !WAEHLBAR.contains(&art) {
                return Err(abgelehnt(format!(
                    "Unbekannte Art {art:?}, erlaubt: {}",
                    WAEHLBAR.join(", ")
                )));
            }
        }
        if wurzel.join(&e.ziel).symlink_metadata().is_ok() || belegt.contains(&e.ziel) {
            return Err(abgelehnt(format!(
                "Namenskollision: am Ziel {:?} existiert bereits eine Datei",
                e.ziel
            )));
        }
        belegt.insert(e.ziel.clone());
        vorhaben.push((datei_id, *e));
    }

    let lauf_str = plan.lauf_id.to_string();
    let mut angelegte_ordner: Vec<String> = Vec::new();
    let mut erledigt: Vec<(Id, String, String)> = Vec::new();

    for (datei_id, e) in vorhaben {
        let ziel_ordner = ordner_von(&e.ziel);
        match ordner_kette_anlegen(&wurzel, ziel_ordner) {
            Ok(neu) => angelegte_ordner.extend(neu),
            Err(err) => {
                for (id, von, _nach) in erledigt.into_iter().rev() {
                    let _ = dateien::verschieben_mit_lauf(v, plan.vault, id, &von, None);
                }
                leere_ordner_entfernen(&wurzel, &angelegte_ordner);
                return Err(err);
            }
        }
        if let Err(err) =
            dateien::verschieben_mit_lauf(v, plan.vault, datei_id, &e.ziel, Some(&lauf_str))
        {
            for (id, von, _nach) in erledigt.into_iter().rev() {
                let _ = dateien::verschieben_mit_lauf(v, plan.vault, id, &von, None);
            }
            leere_ordner_entfernen(&wurzel, &angelegte_ordner);
            return Err(err);
        }
        erledigt.push((datei_id, e.quelle.clone(), e.ziel.clone()));
        if let Some(art) = e.art.as_deref() {
            dateien::einordnen_sortiert(v, plan.vault, datei_id, art, e.herkunft.as_deref())?;
        }
    }

    dateien::anhaengen(
        v,
        vec![dateien::ereignis(json!({
            "art": "sortier_lauf",
            "vault": plan.vault.to_string(),
            "lauf": lauf_str,
            "angelegte_ordner": angelegte_ordner,
        }))],
    )?;

    Ok(AnwendenErgebnis {
        lauf_id: plan.lauf_id,
        verschoben: erledigt.len(),
        angelegte_ordner,
    })
}

/// Undoes all moves of `lauf_id` in reverse order and removes only newly created folders that
/// are completely empty again. Never overwrites existing files.
pub fn rueckgaengig(v: &Vault, vault: Id, lauf_id: &str) -> Result<RueckgaengigErgebnis> {
    let wurzel = dateien::wurzel(v, vault)?;
    let log = dateien::ereignisse(v)?;

    let mut zuege: Vec<DateiVerschobenEreignis> = Vec::new();
    let mut angelegte_ordner: Vec<String> = Vec::new();
    let mut schon_zurueck = false;

    for e in &log.events {
        let Some(v_id) = e
            .get("vault")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<Id>().ok())
        else {
            continue;
        };
        if v_id != vault {
            continue;
        }
        match e.get("art").and_then(Value::as_str) {
            Some("datei_verschoben") => {
                if let Ok(ev) =
                    serde_json::from_value::<DateiVerschobenEreignis>(Value::Object(e.clone()))
                {
                    if ev.lauf.as_deref() == Some(lauf_id) {
                        zuege.push(ev);
                    }
                }
            }
            Some("sortier_lauf") if e.get("lauf").and_then(Value::as_str) == Some(lauf_id) => {
                if let Some(arr) = e.get("angelegte_ordner").and_then(Value::as_array) {
                    for item in arr {
                        if let Some(s) = item.as_str() {
                            angelegte_ordner.push(s.to_string());
                        }
                    }
                }
            }
            Some("sortier_rueckgaengig")
                if e.get("lauf").and_then(Value::as_str) == Some(lauf_id) =>
            {
                schon_zurueck = true;
            }
            _ => {}
        }
    }

    if schon_zurueck {
        return Err(abgelehnt(format!(
            "Sortierlauf {lauf_id} wurde bereits rückgängig gemacht"
        )));
    }
    if zuege.is_empty() {
        return Err(abgelehnt(format!(
            "Keine verschobenen Dateien für Lauf {lauf_id} gefunden"
        )));
    }

    // Pre-flight check in reverse order so undo does not leave half-restored state on conflict.
    let aktuelle: HashMap<Id, String> = dateien::dateien(v, vault)?
        .into_iter()
        .map(|d| (d.kennung, d.pfad))
        .collect();
    for ev in zuege.iter().rev() {
        dateien::pruefe_pfad(&ev.von)?;
        dateien::pruefe_pfad(&ev.nach)?;
        if aktuelle.get(&ev.datei).map(String::as_str) != Some(ev.nach.as_str()) {
            return Err(abgelehnt(format!(
                "Datei {} liegt nicht mehr unter {:?}",
                ev.datei, ev.nach
            )));
        }
        if !wurzel.join(&ev.nach).is_file() {
            return Err(abgelehnt(format!(
                "Datei {:?} liegt nicht auf der Platte",
                ev.nach
            )));
        }
        if wurzel.join(&ev.von).symlink_metadata().is_ok() {
            return Err(abgelehnt(format!(
                "Rückgängig abgebrochen: am Ursprung {:?} liegt bereits eine Datei",
                ev.von
            )));
        }
        let ursprung_ordner = ordner_von(&ev.von);
        if !ursprung_ordner.is_empty() && !wurzel.join(ursprung_ordner).is_dir() {
            return Err(abgelehnt(format!(
                "Ursprungsordner {ursprung_ordner:?} existiert nicht mehr"
            )));
        }
    }

    for ev in zuege.iter().rev() {
        dateien::verschieben_mit_lauf(v, vault, ev.datei, &ev.von, None)?;
    }

    let entfernte_ordner = leere_ordner_entfernen(&wurzel, &angelegte_ordner);
    dateien::anhaengen(
        v,
        vec![dateien::ereignis(json!({
            "art": "sortier_rueckgaengig",
            "vault": vault.to_string(),
            "lauf": lauf_id,
            "entfernte_ordner": entfernte_ordner,
        }))],
    )?;

    Ok(RueckgaengigErgebnis {
        lauf_id: lauf_id.to_string(),
        zurueckgeschoben: zuege.len(),
        entfernte_ordner,
    })
}

#[cfg(test)]
mod tests;
