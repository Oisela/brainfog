//! Local chapter-prerequisite DAG derived once from PC1's script TOC (PC2).
//! Stored in `.lern/kapitel-graph/<hash>.json` (never in vault git) and invalidated whenever the
//! PDF's `size-mtime` stamp OR the normalized PC1 TOC hash changes. Feeds both Phase 0
//! prerequisite checks and the Landkarte data layer.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::atomic::write_json;
use crate::bretter::plan::{gliederung, LektionKapitel};
use crate::error::{Error, Result};
use crate::ki::{self, Prompt};
use crate::skript_cache::{self, CacheStatus};
use crate::vault::LOCAL_DIR;
use crate::{pdf, pdftext, Vault};

pub(crate) const ORDNER: &str = "kapitel-graph";
pub const SCHEMA: u32 = 1;
pub const MAX_KANTEN: usize = 600;
pub const MAX_GRUND_ZEICHEN: usize = 120;

pub const PROMPT_NAME: &str = "kapitel-voraussetzungen";
pub const STANDARD_PROMPT: &str = include_str!("ki/kapitel-voraussetzungen.md");
pub const WERKZEUG: &str = "kapitel_voraussetzungen";

/// Origin of the prerequisite edges stored in [`KapitelGraph`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KapitelGraphHerkunft.ts"))]
pub enum GraphHerkunft {
    TocRegel,
    Modell,
}

/// One chapter node in the prerequisite DAG.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KapitelKnoten.ts"))]
pub struct KapitelKnoten {
    pub id: String,
    pub titel: String,
    pub ebene: u32,
    pub von: u32,
    pub bis: u32,
}

/// One directed prerequisite edge (`von` is required before `nach`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KapitelKante.ts"))]
pub struct KapitelKante {
    pub von: String,
    pub nach: String,
    pub grund: String,
}

/// Local chapter-prerequisite DAG derived from a script's PC1 TOC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KapitelGraph.ts"))]
pub struct KapitelGraph {
    pub schema: u32,
    pub quelle: String,
    pub stempel: String,
    pub toc_stempel: String,
    pub herkunft: GraphHerkunft,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub knoten: Vec<KapitelKnoten>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kanten: Vec<KapitelKante>,
}

/// Freshness summary for one script's cached prerequisite graph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KapitelGraphStatus.ts"))]
pub struct KapitelGraphStatus {
    pub quelle: String,
    pub status: CacheStatus,
    pub stempel_aktuell: Option<String>,
    pub stempel_cache: Option<String>,
    pub knoten_anzahl: usize,
    pub kanten_anzahl: usize,
}

/// Prepared prompt and TOC-only baseline for one cheap prerequisite-edge refinement call.
#[derive(Debug, Clone)]
pub struct Auftrag {
    pub quelle: String,
    pub stempel: String,
    pub toc_stempel: String,
    pub knoten: Vec<KapitelKnoten>,
    pub prompt: Prompt,
    pub kontext: String,
}

fn cache_datei(vault: &Vault, quelle: &str) -> PathBuf {
    vault
        .root()
        .join(LOCAL_DIR)
        .join(ORDNER)
        .join(format!("{}.json", pdftext::quelle_hash(quelle)))
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn pruefe_quelle<'a>(vault: &Vault, quelle: &'a str) -> Result<&'a str> {
    let quelle = quelle.trim();
    if !pdf::gueltige_quelle(quelle) {
        return Err(abgelehnt(format!("Ungültige PDF-Quelle: `{quelle}`")));
    }
    pdftext::nicht_verdeckt(vault, quelle)?;
    Ok(quelle)
}

fn lese_roh(vault: &Vault, quelle: &str) -> Option<KapitelGraph> {
    let text = std::fs::read_to_string(cache_datei(vault, quelle)).ok()?;
    let g: KapitelGraph = serde_json::from_str(&text).ok()?;
    (g.schema == SCHEMA && g.quelle == quelle).then_some(g)
}

fn speichern(vault: &Vault, graph: &KapitelGraph) -> Result<()> {
    let wert = serde_json::to_value(graph)?;
    write_json(&cache_datei(vault, &graph.quelle), &wert)
}

/// Deterministic short SHA-256 fingerprint of a PC1 TOC so TOC updates invalidate the graph.
pub fn toc_hash(toc: &[LektionKapitel]) -> String {
    let raw = serde_json::to_vec(toc).unwrap_or_default();
    let hash = format!("{:x}", Sha256::digest(&raw));
    hash[..16].to_string()
}

fn ist_aktuell(graph: &KapitelGraph, stempel: Option<&str>, toc_stempel: Option<&str>) -> bool {
    stempel == Some(graph.stempel.as_str())
        && toc_stempel.is_none_or(|t| t == graph.toc_stempel.as_str())
}

/// Checks freshness against both the PDF `size-mtime` stamp and the current PC1 TOC hash.
pub fn status(vault: &Vault, quelle: &str) -> Result<KapitelGraphStatus> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let stempel_aktuell = pdf::finde(vault, quelle)?.and_then(|p| pdftext::stempel(&p));
    let toc_aktuell = skript_cache::lesen_aktuell(vault, quelle)?
        .filter(|c| !c.toc.is_empty())
        .map(|c| toc_hash(&c.toc));
    let graph = lese_roh(vault, quelle);
    let (status, stempel_cache, knoten_anzahl, kanten_anzahl) = match graph {
        None => (CacheStatus::Fehlt, None, 0, 0),
        Some(g) => {
            let st = if ist_aktuell(&g, stempel_aktuell.as_deref(), toc_aktuell.as_deref()) {
                CacheStatus::Aktuell
            } else {
                CacheStatus::Veraltet
            };
            (st, Some(g.stempel), g.knoten.len(), g.kanten.len())
        }
    };
    Ok(KapitelGraphStatus {
        quelle: quelle.to_string(),
        status,
        stempel_aktuell,
        stempel_cache,
        knoten_anzahl,
        kanten_anzahl,
    })
}

/// Returns the cached prerequisite graph only when both PDF stamp and PC1 TOC hash still match.
pub fn lesen_aktuell(vault: &Vault, quelle: &str) -> Result<Option<KapitelGraph>> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let Some(g) = lese_roh(vault, quelle) else {
        return Ok(None);
    };
    let stempel_aktuell = pdf::finde(vault, quelle)?.and_then(|p| pdftext::stempel(&p));
    let toc_aktuell = skript_cache::lesen_aktuell(vault, quelle)?
        .filter(|c| !c.toc.is_empty())
        .map(|c| toc_hash(&c.toc));
    Ok(ist_aktuell(&g, stempel_aktuell.as_deref(), toc_aktuell.as_deref()).then_some(g))
}

/// Verifies that `kanten` reference only existing nodes, have no self-loops or duplicates, and
/// form a strict DAG (Kahn's algorithm).
pub fn pruefe_dag(knoten: &[KapitelKnoten], kanten: &[KapitelKante]) -> Result<()> {
    let bekannt: BTreeSet<&str> = knoten.iter().map(|k| k.id.as_str()).collect();
    let mut gesehen: BTreeSet<(&str, &str)> = BTreeSet::new();
    let mut eingrad: BTreeMap<&str, usize> = knoten.iter().map(|k| (k.id.as_str(), 0)).collect();
    let mut nachbar: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for k in kanten {
        if !bekannt.contains(k.von.as_str()) || !bekannt.contains(k.nach.as_str()) {
            return Err(abgelehnt(format!(
                "Unbekannte Kapitel-ID in Kante `{} -> {}`.",
                k.von, k.nach
            )));
        }
        if k.von == k.nach {
            return Err(abgelehnt(format!("Selbstkante bei Kapitel `{}`.", k.von)));
        }
        if !gesehen.insert((k.von.as_str(), k.nach.as_str())) {
            return Err(abgelehnt(format!(
                "Doppelte Kante `{} -> {}`.",
                k.von, k.nach
            )));
        }
        *eingrad.entry(k.nach.as_str()).or_default() += 1;
        nachbar
            .entry(k.von.as_str())
            .or_default()
            .push(k.nach.as_str());
    }
    let mut queue: VecDeque<&str> = eingrad
        .iter()
        .filter(|(_, &deg)| deg == 0)
        .map(|(&id, _)| id)
        .collect();
    let mut besucht = 0usize;
    while let Some(u) = queue.pop_front() {
        besucht += 1;
        for &v in nachbar.get(u).into_iter().flatten() {
            if let Some(deg) = eingrad.get_mut(v) {
                *deg -= 1;
                if *deg == 0 {
                    queue.push_back(v);
                }
            }
        }
    }
    if besucht != knoten.len() {
        return Err(abgelehnt("Kapitel-Graph enthält einen Zyklus."));
    }
    Ok(())
}

/// Pure deterministic derivation of a forward-only prerequisite DAG from PC1 TOC entries.
/// Frame headings (`Vorwort`, `Inhalt`, `Literatur`, …) are excluded.
pub fn ableiten(quelle: &str, stempel: &str, toc: &[LektionKapitel]) -> KapitelGraph {
    let knoten: Vec<KapitelKnoten> = toc
        .iter()
        .filter(|k| !gliederung::ist_rahmen_kapitel(&k.titel))
        .enumerate()
        .map(|(i, k)| KapitelKnoten {
            id: format!("k{}", i + 1),
            titel: k.titel.clone(),
            ebene: k.ebene,
            von: k.von,
            bis: k.bis,
        })
        .collect();
    let mut kanten = Vec::new();
    let mut stack: Vec<(u32, String)> = Vec::new();
    let mut letzter_geschwister: BTreeMap<(Option<String>, u32), String> = BTreeMap::new();
    for k in &knoten {
        while stack.last().is_some_and(|(e, _)| *e >= k.ebene) {
            stack.pop();
        }
        let elter = stack.last().map(|(_, id)| id.clone());
        if let Some(prev) = letzter_geschwister.get(&(elter.clone(), k.ebene)) {
            let grund = if k.ebene == 1 {
                "vorheriges Hauptkapitel"
            } else {
                "vorheriger Abschnitt"
            };
            kanten.push(KapitelKante {
                von: prev.clone(),
                nach: k.id.clone(),
                grund: grund.to_string(),
            });
        } else if let Some(parent_id) = &elter {
            kanten.push(KapitelKante {
                von: parent_id.clone(),
                nach: k.id.clone(),
                grund: "Oberkapitel".to_string(),
            });
        }
        letzter_geschwister.insert((elter, k.ebene), k.id.clone());
        stack.push((k.ebene, k.id.clone()));
    }
    KapitelGraph {
        schema: SCHEMA,
        quelle: quelle.to_string(),
        stempel: stempel.to_string(),
        toc_stempel: toc_hash(toc),
        herkunft: GraphHerkunft::TocRegel,
        knoten,
        kanten,
    }
}

/// Derives and stores the prerequisite DAG atomically from the current PC1 script cache.
/// Returns `Ok(None)` when the PC1 cache is missing, stale, or has no TOC.
pub fn aus_skript_cache(vault: &Vault, quelle: &str) -> Result<Option<KapitelGraph>> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let Some(cache) = skript_cache::lesen_aktuell(vault, quelle)? else {
        return Ok(None);
    };
    if cache.toc.is_empty() {
        return Ok(None);
    }
    let graph = ableiten(quelle, &cache.stempel, &cache.toc);
    pruefe_dag(&graph.knoten, &graph.kanten)?;
    speichern(vault, &graph)?;
    Ok(Some(graph))
}

/// Prepares the TOC-only input for one cheap prerequisite-refinement model call.
pub fn auftrag(vault: &Vault, quelle: &str) -> ki::Result<Auftrag> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let cache = skript_cache::lesen_aktuell(vault, quelle)?
        .filter(|c| !c.toc.is_empty())
        .ok_or_else(|| abgelehnt("Kein aktuelles Inhaltsverzeichnis im Skript-Cache."))?;
    let basis = ableiten(quelle, &cache.stempel, &cache.toc);
    let mut kontext = format!("Skript „{quelle}“ — Kapitel-Liste (nur TOC):\n");
    for k in &basis.knoten {
        kontext.push_str(&format!(
            "- {} (Ebene {}, S. {}-{}): {}\n",
            k.id, k.ebene, k.von, k.bis, k.titel
        ));
    }
    Ok(Auftrag {
        quelle: quelle.to_string(),
        stempel: cache.stempel,
        toc_stempel: basis.toc_stempel,
        knoten: basis.knoten,
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, STANDARD_PROMPT)?,
        kontext,
    })
}

/// Tool schema for the single cheap TOC-only prerequisite call.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Speichert gerichtete, zyklenfreie Kapitel-Voraussetzungskanten. Genau einmal aufrufen.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["kanten"],
            "properties": {
                "kanten": {
                    "type": "array",
                    "maxItems": MAX_KANTEN,
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["von", "nach", "grund"],
                        "properties": {
                            "von": {"type": "string"},
                            "nach": {"type": "string"},
                            "grund": {"type": "string"},
                        },
                    },
                },
            },
        },
    }])
}

/// Validates model-proposed prerequisite edges (dropping unknown IDs, self-edges, duplicates,
/// and any edge that would introduce a cycle) and saves the resulting DAG atomically.
pub fn annehmen(vault: &Vault, auftrag: &Auftrag, eingabe: &Value) -> Result<KapitelGraph> {
    pdftext::nicht_verdeckt(vault, &auftrag.quelle)?;
    if !eingabe.is_object() {
        return Err(abgelehnt("Ungültige Antwort der Kapitel-Voraussetzungen."));
    }
    let mut kanten: Vec<KapitelKante> = Vec::new();
    for e in eingabe["kanten"].as_array().into_iter().flatten() {
        let Some(von) = e["von"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(nach) = e["nach"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let grund: String = e["grund"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.chars().any(char::is_control))
            .unwrap_or("Voraussetzung")
            .chars()
            .take(MAX_GRUND_ZEICHEN)
            .collect();
        let kandidat = KapitelKante {
            von: von.to_string(),
            nach: nach.to_string(),
            grund,
        };
        kanten.push(kandidat);
        if pruefe_dag(&auftrag.knoten, &kanten).is_err() {
            kanten.pop();
        }
        if kanten.len() >= MAX_KANTEN {
            break;
        }
    }
    let graph = KapitelGraph {
        schema: SCHEMA,
        quelle: auftrag.quelle.clone(),
        stempel: auftrag.stempel.clone(),
        toc_stempel: auftrag.toc_stempel.clone(),
        herkunft: GraphHerkunft::Modell,
        knoten: auftrag.knoten.clone(),
        kanten,
    };
    speichern(vault, &graph)?;
    Ok(graph)
}

/// Returns all direct and transitive prerequisite chapters for the matching node ID or title
/// substring in BFS order (nearest direct predecessors first). Used by Phase 0 and Landkarte.
pub fn vorbedingungen_fuer(graph: &KapitelGraph, thema_oder_kapitel: &str) -> Vec<KapitelKnoten> {
    let gesucht = thema_oder_kapitel.trim().to_lowercase();
    if gesucht.is_empty() {
        return Vec::new();
    }
    let Some(ziel) = graph
        .knoten
        .iter()
        .find(|k| k.id.eq_ignore_ascii_case(&gesucht) || k.titel.to_lowercase().contains(&gesucht))
    else {
        return Vec::new();
    };
    let mut vorgaenger: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for k in &graph.kanten {
        vorgaenger
            .entry(k.nach.as_str())
            .or_default()
            .push(k.von.as_str());
    }
    let mut gefunden = BTreeSet::new();
    let mut reihenfolge = Vec::new();
    let mut queue = VecDeque::new();
    queue.push_back(ziel.id.as_str());
    while let Some(cur) = queue.pop_front() {
        for &prev in vorgaenger.get(cur).into_iter().flatten() {
            if prev != ziel.id.as_str() && gefunden.insert(prev) {
                reihenfolge.push(prev);
                queue.push_back(prev);
            }
        }
    }
    let nach_id: BTreeMap<&str, &KapitelKnoten> =
        graph.knoten.iter().map(|k| (k.id.as_str(), k)).collect();
    reihenfolge
        .into_iter()
        .filter_map(|id| nach_id.get(id).copied().cloned())
        .collect()
}

#[cfg(test)]
mod tests;
