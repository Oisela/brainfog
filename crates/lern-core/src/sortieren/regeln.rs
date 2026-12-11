//! Deterministic local sorting rules (`sortier_regel` events in `dateien/`).
//! Evaluated before any AI call so repeated patterns cost zero tokens.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::dateien::{self, WAEHLBAR};
use crate::error::{Error, Result};
use crate::sortieren::GeplanterZug;
use crate::{Id, Vault};

/// A deterministic sorting rule mapping a keyword or extension to a target folder and optional kind.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SortierRegel {
    pub id: Id,
    pub vault: Id,
    /// Keyword (umlaut-folded substring) or file extension starting with `.` (e.g. `.pdf`).
    pub muster: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cortex: Option<String>,
    pub ziel_ordner: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub art: Option<String>,
    pub aktiv: bool,
}

/// Result of evaluating files against local sorting rules before an AI call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegelAuswertung {
    /// Files matched by an active local rule, ready as planned moves.
    pub treffer: Vec<GeplanterZug>,
    /// Files not matched by any local rule (left for AI or manual sorting).
    pub offen: Vec<String>,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// Appends a `sortier_regel` event to the `dateien/` log (create, update, or deactivate).
pub fn regel_speichern(v: &Vault, regel: &SortierRegel) -> Result<()> {
    let muster = regel.muster.trim();
    if muster.is_empty() {
        return Err(abgelehnt("Regel-Muster darf nicht leer sein"));
    }
    dateien::pruefe_ordner(&regel.ziel_ordner)?;
    if let Some(art) = regel.art.as_deref() {
        if !WAEHLBAR.contains(&art) {
            return Err(abgelehnt(format!(
                "unbekannte Art {art:?}, erlaubt: {}",
                WAEHLBAR.join(", ")
            )));
        }
    }
    let cortex = regel
        .cortex
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty());
    let mut e = json!({
        "art": "sortier_regel",
        "vault": regel.vault.to_string(),
        "regel": regel.id.to_string(),
        "muster": muster,
        "ziel_ordner": regel.ziel_ordner,
        "aktiv": regel.aktiv,
    });
    if let Some(c) = cortex {
        e["cortex"] = c.into();
    }
    if let Some(art) = regel.art.as_deref() {
        e["dateiart"] = art.into();
    }
    dateien::anhaengen(v, vec![dateien::ereignis(e)])
}

/// Toggles an existing rule's `aktiv` flag append-only in the `dateien/` log.
pub fn regel_aktiv_setzen(v: &Vault, vault: Id, regel_id: Id, aktiv: bool) -> Result<()> {
    let mut regel = regeln_laden(v, vault)?
        .into_iter()
        .find(|r| r.id == regel_id)
        .ok_or_else(|| abgelehnt(format!("Sortier-Regel {regel_id} nicht gefunden")))?;
    regel.aktiv = aktiv;
    regel_speichern(v, &regel)
}

/// Replays all `sortier_regel` events for `vault` (last event per rule ID wins).
pub fn regeln_laden(v: &Vault, vault: Id) -> Result<Vec<SortierRegel>> {
    let log = dateien::ereignisse(v)?;
    let mut stand: BTreeMap<Id, SortierRegel> = BTreeMap::new();
    for e in &log.events {
        if e.get("art").and_then(Value::as_str) != Some("sortier_regel") {
            continue;
        }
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
        let (Some(id), Some(muster), Some(ziel_ordner), Some(aktiv)) = (
            e.get("regel")
                .and_then(Value::as_str)
                .and_then(|s| s.parse::<Id>().ok()),
            e.get("muster").and_then(Value::as_str),
            e.get("ziel_ordner").and_then(Value::as_str),
            e.get("aktiv").and_then(Value::as_bool),
        ) else {
            continue;
        };
        if dateien::pruefe_ordner(ziel_ordner).is_err() {
            continue;
        }
        stand.insert(
            id,
            SortierRegel {
                id,
                vault,
                muster: muster.to_string(),
                cortex: e.get("cortex").and_then(Value::as_str).map(str::to_string),
                ziel_ordner: ziel_ordner.to_string(),
                art: e
                    .get("dateiart")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                aktiv,
            },
        );
    }
    Ok(stand.into_values().collect())
}

/// Returns whether an active rule matches the relative file path `pfad`.
/// A pattern starting with `.` matches the file extension (case-insensitive);
/// any other pattern matches as an umlaut-folded case-insensitive substring of `pfad`.
pub fn regel_passt(regel: &SortierRegel, pfad: &str) -> bool {
    if !regel.aktiv {
        return false;
    }
    let muster = regel.muster.trim();
    if muster.is_empty() {
        return false;
    }
    if muster.starts_with('.') {
        let name = pfad.rsplit('/').next().unwrap_or(pfad);
        name.to_lowercase().ends_with(&muster.to_lowercase())
    } else {
        dateien::gefaltet(pfad).contains(&dateien::gefaltet(muster))
    }
}

/// Evaluates `pfade` against `regeln` (first active matching rule wins).
/// Files already inside the matched `ziel_ordner` are treated as matched without a redundant move.
pub fn regeln_auswerten(regeln: &[SortierRegel], pfade: &[String]) -> RegelAuswertung {
    let mut treffer = Vec::new();
    let mut offen = Vec::new();
    for pfad in pfade {
        let Some(regel) = regeln.iter().find(|r| regel_passt(r, pfad)) else {
            offen.push(pfad.clone());
            continue;
        };
        let (ordner, name) = pfad.rsplit_once('/').unwrap_or(("", pfad.as_str()));
        if ordner == regel.ziel_ordner {
            continue;
        }
        let ziel = if regel.ziel_ordner.is_empty() {
            name.to_string()
        } else {
            format!("{}/{name}", regel.ziel_ordner)
        };
        treffer.push(GeplanterZug {
            quelle: pfad.clone(),
            ziel,
            art: regel.art.clone(),
            herkunft: None,
            begruendung: Some(format!("Lokale Regel: {}", regel.muster)),
        });
    }
    RegelAuswertung { treffer, offen }
}
