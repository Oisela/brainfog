//! Assembles the stable system-prompt additions for one tutor turn (0.9, FL8):
//! - Top-3 tile routing across all 21 templates when `routing_stand` is supplied
//!   ([`kacheln::system_mit_kacheln`]),
//! - saved A/B choices from the Vault (`cortex/g2-kalibrierung.json` and
//!   `cortex/g3-ab-praeferenzen.json`), wrapped as data and filtered against G1,
//! - optional active rules pruned by effect via [`ace::prune`].
//!
//! Every section is bounded, deduplicated, skipped if its heading is already present, and stays
//! byte-identical within a session so prompt caches remain warm.

use std::collections::{BTreeMap, BTreeSet};

use lern_core::assembler_abgleich::{
    schaetze_prompt_tokens, Ablehnungsgrund, GedaechtnisId, KandidatEintrag, KandidatStatus,
    SteuerungsAktion, SteuerungsQuelle, SteuerungsVerdict,
};
use lern_core::decision_router::Entscheidung;
use lern_core::dialog::datenblock;
use lern_core::didaktik_policy::{DidaktikState, REGIE_KOPF};
use lern_core::gehirn::{KontextRaster, RoutingStand};
use lern_core::{Id, Vault};
use serde_json::Value;

use crate::{ace, kacheln};

/// Single-source-of-truth return value of [`baue_system_mit_bericht`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssemblerErgebnis {
    pub system: String,
    pub kandidaten: Vec<KandidatEintrag>,
    pub verdicts: Vec<SteuerungsVerdict>,
}

/// Relative Vault path for Admin G2 A/B calibration (matches `ab_training.rs`).
pub const G2_KALIBRIERUNG_DATEI: &str = "cortex/g2-kalibrierung.json";
/// Relative Vault path for personal G3 A/B style preferences (matches `ab_training.rs`).
pub const G3_PRAEFERENZEN_DATEI: &str = "cortex/g3-ab-praeferenzen.json";

/// Heading of the vault-backed A/B preference block.
pub const AB_KOPF: &str = "# A/B-Wahlen";
/// Heading of the ACE-pruned active-rules block.
pub const ACE_KOPF: &str = "# Gelernte Regeln";
/// Heading of the deterministic didactic control block.
pub const DIDAKTIK_KOPF: &str = REGIE_KOPF;

/// Hard character caps (~4 chars/token) so prompt additions stay compact.
pub const MAX_AB_BLOCK_ZEICHEN: usize = 900;
pub const MAX_AB_EINTRAG_TEXT: usize = 160;
pub const MAX_ACE_REGELN: usize = 8;
pub const MAX_ACE_BLOCK_ZEICHEN: usize = 900;
pub const MAX_ZUSATZ_ZEICHEN: usize = 2_700;

const MAX_AB_DATEI_BYTES: u64 = 256 * 1024;
const MAX_G2_TITEL_ZEICHEN: usize = 60;
const MAX_VORLAGE_KEY_LEN: usize = 128;

/// An active learned rule with its ACE effectiveness counters and prompt text.
#[derive(Debug, Clone, PartialEq)]
pub struct AktiveRegel {
    pub meta: ace::Regel,
    pub text: String,
}

/// Optional routing, ACE, and didactic policy inputs for a single tutor turn.
#[derive(Debug, Clone, Default)]
pub struct ZugKontext<'a> {
    pub routing_stand: Option<&'a RoutingStand>,
    pub kontext: KontextRaster,
    pub baseline: Option<f64>,
    pub seed: Option<u64>,
    pub ace_regeln: &'a [AktiveRegel],
    pub didaktik: Option<&'a DidaktikState>,
    /// Optional pre-selected template from the fast Decision-Model Router (#2636).
    pub vorlage_entscheidung: Option<&'a Entscheidung>,
}

/// Appends Top-3 routing, saved G2/G3 A/B choices, and pruned ACE rules to the stable `system`
/// prompt without duplicating headings or exceeding [`MAX_ZUSATZ_ZEICHEN`].
pub fn baue_system(vault: &Vault, sitzung: Id, system: &str, kontext: &ZugKontext<'_>) -> String {
    baue_system_mit_bericht(vault, sitzung, system, kontext).system
}

/// Productive single-source-of-truth assembler: builds the stable system prompt additions AND
/// returns the exact G1–G6 candidate accounting and steering verdicts produced in the same pass.
pub fn baue_system_mit_bericht(
    vault: &Vault,
    sitzung: Id,
    system: &str,
    kontext: &ZugKontext<'_>,
) -> AssemblerErgebnis {
    let mut out = system.to_string();
    let mut genutzt = 0usize;
    let mut kandidaten = Vec::new();
    let mut verdicts = Vec::new();

    if let Some(stand) = kontext.routing_stand {
        let baseline = kontext.baseline.unwrap_or(kacheln::STANDARD_BASELINE);
        let seed = kontext
            .seed
            .unwrap_or_else(|| kacheln::sitzungs_seed(sitzung));
        let vorwahl = kontext.vorlage_entscheidung.map(|e| e.vorlage.as_str());
        let (nach_kacheln, mut k_kand, mut k_verdicts) = kacheln::system_mit_kacheln_mit_bericht(
            &out,
            stand,
            kontext.kontext,
            baseline,
            seed,
            vorwahl,
        );
        let kachel_delta = nach_kacheln
            .chars()
            .count()
            .saturating_sub(out.chars().count());
        if kachel_delta <= MAX_ZUSATZ_ZEICHEN {
            genutzt += kachel_delta;
            out = nach_kacheln;
        } else {
            for k in &mut k_kand {
                if k.status != KandidatStatus::Verworfen {
                    k.status = KandidatStatus::Verworfen;
                    k.grund = Some(Ablehnungsgrund::Budget);
                    k.detail = Some("MAX_ZUSATZ_ZEICHEN überschritten".into());
                }
            }
        }
        kandidaten.extend(k_kand);
        verdicts.append(&mut k_verdicts);
    }

    if !kacheln::hat_abschnitt(&out, AB_KOPF) {
        let sep = if out.is_empty() { 0 } else { 2 };
        let budget = MAX_AB_BLOCK_ZEICHEN.min(MAX_ZUSATZ_ZEICHEN.saturating_sub(genutzt + sep));
        let (ab_opt, mut ab_kand, mut ab_verdicts) = ab_block_mit_bericht(vault, budget);
        kandidaten.append(&mut ab_kand);
        verdicts.append(&mut ab_verdicts);
        if let Some(block) = ab_opt {
            genutzt += sep + block.chars().count();
            haenge_an(&mut out, &block);
        }
    } else {
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G2,
            quelle: "ab-wahlen".into(),
            titel: AB_KOPF.into(),
            status: KandidatStatus::Verworfen,
            tokens: schaetze_prompt_tokens(MAX_AB_BLOCK_ZEICHEN),
            grund: Some(Ablehnungsgrund::Duplikat),
            detail: Some("Abschnitt bereits im System-Prompt".into()),
        });
    }

    if !kontext.ace_regeln.is_empty() {
        if !kacheln::hat_abschnitt(&out, ACE_KOPF) {
            let sep = if out.is_empty() { 0 } else { 2 };
            let budget =
                MAX_ACE_BLOCK_ZEICHEN.min(MAX_ZUSATZ_ZEICHEN.saturating_sub(genutzt + sep));
            let (ace_opt, mut ace_kand, mut ace_verdicts) =
                ace_block_mit_bericht(kontext.ace_regeln, budget);
            kandidaten.append(&mut ace_kand);
            verdicts.append(&mut ace_verdicts);
            if let Some(block) = ace_opt {
                haenge_an(&mut out, &block);
            }
        } else {
            for r in kontext.ace_regeln {
                kandidaten.push(KandidatEintrag {
                    gedaechtnis: if r.meta.g1 {
                        GedaechtnisId::G1
                    } else {
                        GedaechtnisId::G6
                    },
                    quelle: "ace".into(),
                    titel: r.meta.id.clone(),
                    status: KandidatStatus::Verworfen,
                    tokens: schaetze_prompt_tokens(r.text.len()),
                    grund: Some(Ablehnungsgrund::Duplikat),
                    detail: Some("Abschnitt bereits im System-Prompt".into()),
                });
            }
        }
    }

    AssemblerErgebnis {
        system: out,
        kandidaten,
        verdicts,
    }
}

fn haenge_an(ziel: &mut String, block: &str) {
    if !ziel.is_empty() {
        ziel.push_str("\n\n");
    }
    ziel.push_str(block);
}

fn eine_zeile_kuerzen(text: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    let sauber = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if sauber.chars().count() <= max {
        return sauber;
    }
    let mut gekuerzt: String = sauber.chars().take(max.saturating_sub(1)).collect();
    gekuerzt.push('…');
    gekuerzt
}

fn eine_zeile(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn gueltige_variante(val: Option<&Value>) -> Option<&'static str> {
    match val.and_then(Value::as_str).map(str::trim) {
        Some("A") => Some("A"),
        Some("B") => Some("B"),
        _ => None,
    }
}

fn gueltiger_vorlage_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_VORLAGE_KEY_LEN
        && !key.starts_with('-')
        && !key.ends_with('-')
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn confidence_text(val: Option<&Value>) -> String {
    match val
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .map(|v| v.clamp(0.0, 100.0))
    {
        Some(c) => format!(", {c:.0} %"),
        None => String::new(),
    }
}

fn lies_json_objekt(vault: &Vault, rel: &str) -> Option<serde_json::Map<String, Value>> {
    let pfad = vault.root().join(rel);
    let meta = std::fs::symlink_metadata(&pfad).ok()?;
    if !meta.file_type().is_file() || meta.len() > MAX_AB_DATEI_BYTES {
        return None;
    }
    let inhalt = std::fs::read_to_string(&pfad).ok()?;
    match serde_json::from_str::<Value>(&inhalt).ok()? {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

struct AbVerstaendnisSignal {
    prio: u8,
    status_label: Option<String>,
    vermeiden: Vec<String>,
}

fn vermeidungs_regel(tag: &str) -> String {
    let sauber = eine_zeile(tag);
    match sauber.to_lowercase().as_str() {
        "rechenbruecke_fehlt" | "rechenbrücke fehlt" => "Rechenbrücke nie überspringen".into(),
        "symbol_ungenutzt" | "symbol ungenutzt" => "Keine ungenutzten Symbole einführen".into(),
        "zu_viel_text" | "zu viel text" => "Kein Fließtext-Ballast auf der Kachel".into(),
        "grafik_unklar" | "grafik unklar" => "Grafik direkt am Objekt beschriften".into(),
        _ => eine_zeile_kuerzen(&sauber, 60),
    }
}

/// Evaluates optional understanding-check signals (`verstaendnis`, `wussteSchon`/`wusste_schon`,
/// `luecken`) so verified effective rules and concrete avoidance rules outrank prior-knowledge hits.
/// Returns `Err(())` if any gap tag violates hard G1 rules.
fn lese_verstaendnis_signal(
    obj: &serde_json::Map<String, Value>,
) -> Result<AbVerstaendnisSignal, ()> {
    let verstaendnis = obj
        .get("verstaendnis")
        .and_then(Value::as_str)
        .map(str::trim)
        .and_then(|s| match s {
            "geloest" | "teilweise" | "nicht_geloest" => Some(s),
            _ => None,
        });
    let wusste_schon = obj
        .get("wussteSchon")
        .or_else(|| obj.get("wusste_schon"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let mut vermeiden = Vec::new();
    let mut gesehen = BTreeSet::new();
    if let Some(arr) = obj.get("luecken").and_then(Value::as_array) {
        for item in arr {
            let Some(roh) = item.as_str() else {
                continue;
            };
            if ace::verstoesst_gegen_g1(roh) {
                return Err(());
            }
            let regel = vermeidungs_regel(roh);
            if !regel.is_empty() && gesehen.insert(regel.to_lowercase()) {
                vermeiden.push(regel);
            }
        }
    }

    let prio = match (verstaendnis, wusste_schon, !vermeiden.is_empty()) {
        (Some("geloest"), false, _) => 3,
        (Some("teilweise" | "nicht_geloest"), false, true) => 2,
        (_, true, false) => 0,
        _ => 1,
    };

    let status_label = match (verstaendnis, wusste_schon) {
        (Some("geloest"), false) => Some("gelöst".into()),
        (Some("geloest"), true) => Some("gelöst, Vorwissen".into()),
        (Some("teilweise"), false) => Some("teilweise".into()),
        (Some("teilweise"), true) => Some("teilweise, Vorwissen".into()),
        (Some("nicht_geloest"), false) => Some("nicht gelöst".into()),
        (Some("nicht_geloest"), true) => Some("nicht gelöst, Vorwissen".into()),
        (None, true) => Some("Vorwissen".into()),
        (None, false) => None,
        _ => None,
    };

    Ok(AbVerstaendnisSignal {
        prio,
        status_label,
        vermeiden,
    })
}

fn haenge_vermeiden_an(zeile: &mut String, vermeiden: &[String]) {
    if !vermeiden.is_empty() {
        zeile.push_str(" | Vermeiden: ");
        zeile.push_str(&vermeiden.join(", "));
    }
}

struct AbZeileEintrag {
    gedaechtnis: GedaechtnisId,
    quelle: &'static str,
    titel: String,
    zeile: String,
    gekuerzt: bool,
    prio: u8,
}

/// Reads calibrated G2 winners from the Vault, sorted deterministically by template key.
/// Entries flagged `codeFixNoetig`, missing a winner variant, or violating G1 are skipped.
#[cfg(test)]
fn g2_zeilen(vault: &Vault) -> Vec<String> {
    g2_zeilen_mit_bericht(vault)
        .0
        .into_iter()
        .map(|e| e.zeile)
        .collect()
}

fn g2_zeilen_mit_bericht(
    vault: &Vault,
) -> (
    Vec<AbZeileEintrag>,
    Vec<KandidatEintrag>,
    Vec<SteuerungsVerdict>,
) {
    let mut verworfen = Vec::new();
    let mut verdicts = Vec::new();
    let Some(root) = lies_json_objekt(vault, G2_KALIBRIERUNG_DATEI) else {
        return (Vec::new(), verworfen, verdicts);
    };
    let Some(eintraege) = root.get("eintraege").and_then(Value::as_object) else {
        return (Vec::new(), verworfen, verdicts);
    };
    let sortiert: BTreeMap<&str, &Value> = eintraege.iter().map(|(k, v)| (k.as_str(), v)).collect();
    let mut zeilen = Vec::new();
    for (map_key, val) in sortiert {
        let Some(obj) = val.as_object() else {
            continue;
        };
        let raw_titel = obj
            .get("gewinnerTitel")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let raw_feedback = obj
            .get("feedback")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let roh_tokens =
            schaetze_prompt_tokens(map_key.len() + raw_titel.len() + raw_feedback.len() + 24);
        if obj.get("codeFixNoetig").and_then(Value::as_bool) == Some(true) {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: G2_KALIBRIERUNG_DATEI.into(),
                titel: map_key.into(),
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("codeFixNoetig aktiv".into()),
            });
            continue;
        }
        let key = match obj
            .get("vorlageKey")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(k) if k == map_key => k,
            Some(_) => {
                verworfen.push(KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G2,
                    quelle: G2_KALIBRIERUNG_DATEI.into(),
                    titel: map_key.into(),
                    status: KandidatStatus::Verworfen,
                    tokens: roh_tokens,
                    grund: Some(Ablehnungsgrund::Score),
                    detail: Some("vorlageKey stimmt nicht überein".into()),
                });
                continue;
            }
            None => map_key,
        };
        if !gueltiger_vorlage_key(key) {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: G2_KALIBRIERUNG_DATEI.into(),
                titel: key.into(),
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("ungültiger Vorlagen-Schlüssel".into()),
            });
            continue;
        }
        let Some(variante) = gueltige_variante(obj.get("gewinnerVariante")) else {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: G2_KALIBRIERUNG_DATEI.into(),
                titel: key.into(),
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("keine gültige Gewinner-Variante".into()),
            });
            continue;
        };
        let Ok(signal) = lese_verstaendnis_signal(obj) else {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: G2_KALIBRIERUNG_DATEI.into(),
                titel: key.into(),
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("G1-No-Spoiler-Verstoß".into()),
            });
            verdicts.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::NoSpoilerGuardrail,
                aktion: SteuerungsAktion::Block,
                regel: "g1_kern:g2_kalibrierung".into(),
                begruendung: format!(
                    "G2-Kalibrierung `{key}` verletzt harte G1-No-Spoiler-Regel und wurde blockiert."
                ),
                ziel: Some(key.into()),
                vorher: None,
                nachher: None,
            });
            continue;
        };
        // Check full raw text before truncation so a long entry cannot hide a G1 violation.
        if ace::verstoesst_gegen_g1(raw_titel) || ace::verstoesst_gegen_g1(raw_feedback) {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: G2_KALIBRIERUNG_DATEI.into(),
                titel: key.into(),
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("G1-No-Spoiler-Verstoß".into()),
            });
            verdicts.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::NoSpoilerGuardrail,
                aktion: SteuerungsAktion::Block,
                regel: "g1_kern:g2_kalibrierung".into(),
                begruendung: format!(
                    "G2-Kalibrierung `{key}` verletzt harte G1-No-Spoiler-Regel und wurde blockiert."
                ),
                ziel: Some(key.into()),
                vorher: None,
                nachher: None,
            });
            continue;
        }
        let titel_voll = eine_zeile(raw_titel);
        let feedback_voll = eine_zeile(raw_feedback);
        let titel = eine_zeile_kuerzen(&titel_voll, MAX_G2_TITEL_ZEICHEN);
        let feedback = eine_zeile_kuerzen(&feedback_voll, MAX_AB_EINTRAG_TEXT);
        let gekuerzt = titel != titel_voll || feedback != feedback_voll;
        let conf = confidence_text(obj.get("confidence"));
        let status_zusatz = signal
            .status_label
            .as_deref()
            .map(|s| format!(", {s}"))
            .unwrap_or_default();
        let mut zeile = format!("- G2 {key}: Variante {variante}");
        if !titel.is_empty() {
            zeile.push_str(&format!(" („{titel}“{conf}{status_zusatz})"));
        } else if !conf.is_empty() || !status_zusatz.is_empty() {
            let klammer = format!("{conf}{status_zusatz}");
            zeile.push_str(&format!(" ({})", klammer.trim_start_matches(", ")));
        }
        if !feedback.is_empty() {
            zeile.push_str(&format!(" — {feedback}"));
        }
        haenge_vermeiden_an(&mut zeile, &signal.vermeiden);
        zeilen.push(AbZeileEintrag {
            gedaechtnis: GedaechtnisId::G2,
            quelle: G2_KALIBRIERUNG_DATEI,
            titel: key.into(),
            zeile,
            gekuerzt,
            prio: signal.prio,
        });
    }
    zeilen.sort_by_key(|a| std::cmp::Reverse(a.prio));
    (zeilen, verworfen, verdicts)
}

/// Comparable key for `gespeichertAm`, ordering missing timestamps after dated ones.
fn g3_zeit(val: &Value) -> (&str, &str) {
    let Some(roh) = val
        .get("gespeichertAm")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return ("", "");
    };
    // shortcut: compares UTC ISO-8601 strings (as written by kalibrierungStore.ts) without offset
    // conversion; parse RFC-3339 with chrono if mixed offsets are ever stored.
    let Some(ohne_z) = roh.strip_suffix('Z') else {
        return (roh, "");
    };
    match ohne_z.split_once('.') {
        Some((sek, frac)) => (sek, frac.trim_end_matches('0')),
        None => (ohne_z, ""),
    }
}

/// Reads personal G3 A/B choices sorted newest-first by `gespeichertAm`, keeping the latest
/// entry per title and dropping entries that violate G1.
#[cfg(test)]
fn g3_zeilen(vault: &Vault) -> Vec<String> {
    g3_zeilen_mit_bericht(vault)
        .0
        .into_iter()
        .map(|e| e.zeile)
        .collect()
}

fn mini_test_urteil_label(urteil: &str) -> Option<&'static str> {
    match urteil.trim().to_lowercase().as_str() {
        "hilft_selbst" => Some("hilft selbst"),
        "zu_vage" => Some("zu vage"),
        "spoiler" => Some("Anti-Spoiler"),
        "genau_richtig" => Some("genau richtig"),
        "zu_einfach" => Some("zu einfach"),
        "zu_steil" => Some("zu steil"),
        "rechenbruecke_fehlt" => Some("Rechenbrücke fehlt"),
        _ => None,
    }
}

fn g3_zeilen_mit_bericht(
    vault: &Vault,
) -> (
    Vec<AbZeileEintrag>,
    Vec<KandidatEintrag>,
    Vec<SteuerungsVerdict>,
) {
    let mut verworfen = Vec::new();
    let mut verdicts = Vec::new();
    let Some(root) = lies_json_objekt(vault, G3_PRAEFERENZEN_DATEI) else {
        return (Vec::new(), verworfen, verdicts);
    };
    let Some(eintraege) = root.get("eintraege").and_then(Value::as_array) else {
        return (Vec::new(), verworfen, verdicts);
    };
    let mut sortiert: Vec<&Value> = eintraege.iter().collect();
    sortiert.sort_by(|a, b| g3_zeit(b).cmp(&g3_zeit(a)));
    let mut gesehen = BTreeSet::new();
    let mut zeilen = Vec::new();
    for val in sortiert {
        let Some(obj) = val.as_object() else {
            continue;
        };
        let raw_titel = obj.get("titel").and_then(Value::as_str).unwrap_or_default();
        let raw_text = obj.get("text").and_then(Value::as_str).unwrap_or_default();
        let raw_feedback = obj
            .get("feedback")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let test_art = obj
            .get("test_art")
            .or_else(|| obj.get("testArt"))
            .and_then(Value::as_str)
            .map(str::trim);
        let mini_art = match test_art {
            Some("hinweis") => Some("Hinweis"),
            Some("tempo") => Some("Tempo"),
            _ => None,
        };
        let raw_urteil = obj
            .get("urteil")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let titel_voll = eine_zeile(raw_titel);
        let text_voll = eine_zeile(raw_text);
        let anzeige_titel = if titel_voll.is_empty() {
            eine_zeile_kuerzen(&text_voll, MAX_G2_TITEL_ZEICHEN)
        } else {
            eine_zeile_kuerzen(&titel_voll, MAX_G2_TITEL_ZEICHEN)
        };
        let roh_tokens = schaetze_prompt_tokens(titel_voll.len() + text_voll.len() + 20);
        let variante = gueltige_variante(obj.get("variante"));
        if mini_art.is_none() && variante.is_none() {
            if !anzeige_titel.is_empty() {
                verworfen.push(KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G3,
                    quelle: G3_PRAEFERENZEN_DATEI.into(),
                    titel: anzeige_titel,
                    status: KandidatStatus::Verworfen,
                    tokens: roh_tokens,
                    grund: Some(Ablehnungsgrund::Score),
                    detail: Some("ungültige Variante".into()),
                });
            }
            continue;
        }
        if text_voll.is_empty() {
            continue;
        }
        let Ok(signal) = lese_verstaendnis_signal(obj) else {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G3,
                quelle: G3_PRAEFERENZEN_DATEI.into(),
                titel: anzeige_titel.clone(),
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("G1-No-Spoiler-Verstoß".into()),
            });
            verdicts.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::NoSpoilerGuardrail,
                aktion: SteuerungsAktion::Block,
                regel: "g1_kern:g3_praeferenz".into(),
                begruendung: format!(
                    "G3-Präferenz „{anzeige_titel}“ verletzt harte G1-No-Spoiler-Regel und wurde blockiert."
                ),
                ziel: Some(anzeige_titel),
                vorher: None,
                nachher: None,
            });
            continue;
        };
        if ace::verstoesst_gegen_g1(raw_titel)
            || ace::verstoesst_gegen_g1(raw_text)
            || ace::verstoesst_gegen_g1(raw_feedback)
            || raw_urteil.is_some_and(ace::verstoesst_gegen_g1)
        {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G3,
                quelle: G3_PRAEFERENZEN_DATEI.into(),
                titel: anzeige_titel.clone(),
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("G1-No-Spoiler-Verstoß".into()),
            });
            verdicts.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::NoSpoilerGuardrail,
                aktion: SteuerungsAktion::Block,
                regel: "g1_kern:g3_praeferenz".into(),
                begruendung: format!(
                    "G3-Präferenz „{anzeige_titel}“ verletzt harte G1-No-Spoiler-Regel und wurde blockiert."
                ),
                ziel: Some(anzeige_titel),
                vorher: None,
                nachher: None,
            });
            continue;
        }
        let dedupe_key = if titel_voll.is_empty() {
            text_voll.to_lowercase()
        } else {
            titel_voll.to_lowercase()
        };
        if !gesehen.insert(dedupe_key) {
            verworfen.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G3,
                quelle: G3_PRAEFERENZEN_DATEI.into(),
                titel: anzeige_titel,
                status: KandidatStatus::Verworfen,
                tokens: roh_tokens,
                grund: Some(Ablehnungsgrund::Duplikat),
                detail: Some("ältere Wahl zum selben Titel ersetzt".into()),
            });
            continue;
        }
        let titel = eine_zeile_kuerzen(&titel_voll, MAX_G2_TITEL_ZEICHEN);
        let text = eine_zeile_kuerzen(&text_voll, MAX_AB_EINTRAG_TEXT);
        let gekuerzt = titel != titel_voll || text != text_voll;
        let conf = confidence_text(obj.get("confidence"));
        let status_zusatz = signal
            .status_label
            .as_deref()
            .map(|s| format!(", {s}"))
            .unwrap_or_default();
        let mut zeile = if let Some(art_label) = mini_art {
            let urteil_label = raw_urteil
                .and_then(mini_test_urteil_label)
                .unwrap_or("Signal");
            if titel.is_empty() {
                format!("- G3 [{art_label}] ({urteil_label}{conf}): {text}")
            } else {
                format!("- G3 [{art_label}] {titel} ({urteil_label}{conf}): {text}")
            }
        } else {
            let variante = variante.expect("checked above");
            if titel.is_empty() {
                format!("- G3 (Variante {variante}{conf}{status_zusatz}): {text}")
            } else {
                format!("- G3 {titel} (Variante {variante}{conf}{status_zusatz}): {text}")
            }
        };
        haenge_vermeiden_an(&mut zeile, &signal.vermeiden);
        zeilen.push(AbZeileEintrag {
            gedaechtnis: GedaechtnisId::G3,
            quelle: G3_PRAEFERENZEN_DATEI,
            titel: anzeige_titel,
            zeile,
            gekuerzt,
            prio: if mini_art.is_some() {
                signal.prio.max(2)
            } else {
                signal.prio
            },
        });
    }
    zeilen.sort_by_key(|a| std::cmp::Reverse(a.prio));
    (zeilen, verworfen, verdicts)
}

#[cfg(test)]
fn ab_block(vault: &Vault, budget: usize) -> Option<String> {
    ab_block_mit_bericht(vault, budget).0
}

fn ab_block_mit_bericht(
    vault: &Vault,
    budget: usize,
) -> (Option<String>, Vec<KandidatEintrag>, Vec<SteuerungsVerdict>) {
    let (g2, mut kand, mut verdicts) = g2_zeilen_mit_bericht(vault);
    let (g3, mut g3_verw, mut g3_verd) = g3_zeilen_mit_bericht(vault);
    kand.append(&mut g3_verw);
    verdicts.append(&mut g3_verd);
    if g2.is_empty() && g3.is_empty() {
        return (None, kand, verdicts);
    }
    let kopf = format!("{AB_KOPF}\n");
    // Balance G2 and G3 so many calibration entries do not crowd out personal choices.
    let (g2_limit, g3_limit) = if !g2.is_empty() && !g3.is_empty() {
        (g2.len().min(4), g3.len().min(6))
    } else {
        (g2.len(), g3.len())
    };
    let kandidaten = g2
        .iter()
        .take(g2_limit)
        .chain(g3.iter().take(g3_limit))
        .chain(g2.iter().skip(g2_limit))
        .chain(g3.iter().skip(g3_limit));
    let mut zeilen = Vec::new();
    let mut fertig = None;
    let mut budget_voll = false;
    for e in kandidaten {
        let tokens = schaetze_prompt_tokens(e.zeile.len());
        if budget_voll {
            kand.push(KandidatEintrag {
                gedaechtnis: e.gedaechtnis,
                quelle: e.quelle.into(),
                titel: e.titel.clone(),
                status: KandidatStatus::Verworfen,
                tokens,
                grund: Some(Ablehnungsgrund::Budget),
                detail: Some("MAX_AB_BLOCK_ZEICHEN erschöpft".into()),
            });
            continue;
        }
        zeilen.push(e.zeile.as_str());
        let block = format!("{kopf}{}", datenblock("ab_wahlen", &zeilen.join("\n")));
        if block.chars().count() > budget {
            zeilen.pop();
            budget_voll = true;
            kand.push(KandidatEintrag {
                gedaechtnis: e.gedaechtnis,
                quelle: e.quelle.into(),
                titel: e.titel.clone(),
                status: KandidatStatus::Verworfen,
                tokens,
                grund: Some(Ablehnungsgrund::Budget),
                detail: Some("MAX_AB_BLOCK_ZEICHEN überschritten".into()),
            });
            continue;
        }
        fertig = Some(block);
        kand.push(KandidatEintrag {
            gedaechtnis: e.gedaechtnis,
            quelle: e.quelle.into(),
            titel: e.titel.clone(),
            status: if e.gekuerzt {
                KandidatStatus::Gekuerzt
            } else {
                KandidatStatus::Geladen
            },
            tokens,
            grund: None,
            detail: None,
        });
    }
    (fertig, kand, verdicts)
}

#[cfg(test)]
fn ace_block(regeln: &[AktiveRegel], budget: usize) -> Option<String> {
    ace_block_mit_bericht(regeln, budget).0
}

fn ace_block_mit_bericht(
    regeln: &[AktiveRegel],
    budget: usize,
) -> (Option<String>, Vec<KandidatEintrag>, Vec<SteuerungsVerdict>) {
    let mut kand = Vec::new();
    let mut verdicts = Vec::new();
    let mut zulassig: Vec<&AktiveRegel> = Vec::new();
    for r in regeln {
        if r.meta.id.trim().is_empty() || r.text.trim().is_empty() {
            continue;
        }
        if !r.meta.g1 && ace::verstoesst_gegen_g1(&r.text) {
            kand.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G6,
                quelle: "ace".into(),
                titel: r.meta.id.clone(),
                status: KandidatStatus::Verworfen,
                tokens: schaetze_prompt_tokens(r.text.len()),
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("G1-No-Spoiler-Verstoß".into()),
            });
            verdicts.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::NoSpoilerGuardrail,
                aktion: SteuerungsAktion::Block,
                regel: "g1_kern:ace_regel".into(),
                begruendung: format!(
                    "ACE-Regel `{}` verletzt harte G1-No-Spoiler-Regel und wurde blockiert.",
                    r.meta.id
                ),
                ziel: Some(r.meta.id.clone()),
                vorher: None,
                nachher: None,
            });
            continue;
        }
        zulassig.push(r);
    }
    if zulassig.is_empty() {
        return (None, kand, verdicts);
    }
    // Temporary index IDs make mapping back from `ace::prune` immune to duplicate rule IDs.
    let metas: Vec<ace::Regel> = zulassig
        .iter()
        .enumerate()
        .map(|(i, r)| ace::Regel {
            id: i.to_string(),
            hilfreich: r.meta.hilfreich,
            schaedlich: r.meta.schaedlich,
            g1: r.meta.g1,
        })
        .collect();
    let (behalten, weg) = ace::prune(metas, MAX_ACE_REGELN);
    for m in weg {
        if let Ok(idx) = m.id.parse::<usize>() {
            let r = zulassig[idx];
            kand.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G6,
                quelle: "ace".into(),
                titel: r.meta.id.clone(),
                status: KandidatStatus::Verworfen,
                tokens: schaetze_prompt_tokens(r.text.len()),
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("ACE-Wirkungs-Pruning".into()),
            });
        }
    }
    let mut gesehen = BTreeSet::new();
    let mut block = format!("{ACE_KOPF}\n");
    let mut anzahl = 0usize;
    let mut budget_voll = false;
    for m in behalten {
        let Ok(idx) = m.id.parse::<usize>() else {
            continue;
        };
        let r = zulassig[idx];
        let gid = if r.meta.g1 {
            GedaechtnisId::G1
        } else {
            GedaechtnisId::G6
        };
        let voll = eine_zeile(&r.text);
        let text = eine_zeile_kuerzen(&voll, MAX_AB_EINTRAG_TEXT);
        if text.is_empty() {
            continue;
        }
        let tokens = schaetze_prompt_tokens(text.len() + 2);
        if !gesehen.insert(text.to_lowercase()) {
            kand.push(KandidatEintrag {
                gedaechtnis: gid,
                quelle: "ace".into(),
                titel: r.meta.id.clone(),
                status: KandidatStatus::Verworfen,
                tokens,
                grund: Some(Ablehnungsgrund::Duplikat),
                detail: Some("doppelter Regeltext".into()),
            });
            continue;
        }
        let zeile = if anzahl == 0 {
            format!("- {text}")
        } else {
            format!("\n- {text}")
        };
        if budget_voll || block.chars().count() + zeile.chars().count() > budget {
            budget_voll = true;
            kand.push(KandidatEintrag {
                gedaechtnis: gid,
                quelle: "ace".into(),
                titel: r.meta.id.clone(),
                status: KandidatStatus::Verworfen,
                tokens,
                grund: Some(Ablehnungsgrund::Budget),
                detail: Some("MAX_ACE_BLOCK_ZEICHEN erschöpft".into()),
            });
            continue;
        }
        block.push_str(&zeile);
        anzahl += 1;
        kand.push(KandidatEintrag {
            gedaechtnis: gid,
            quelle: "ace".into(),
            titel: r.meta.id.clone(),
            status: if text != voll {
                KandidatStatus::Gekuerzt
            } else {
                KandidatStatus::Geladen
            },
            tokens,
            grund: None,
            detail: None,
        });
    }
    ((anzahl > 0).then_some(block), kand, verdicts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    #[test]
    fn missing_corrupt_oversized_and_mismatched_ab_files_are_skipped_cleanly() {
        let (_d, v) = vault();
        assert_eq!(ab_block(&v, MAX_AB_BLOCK_ZEICHEN), None);

        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        std::fs::write(cortex.join("g2-kalibrierung.json"), "{kaputt").unwrap();
        std::fs::write(
            cortex.join("g3-ab-praeferenzen.json"),
            " ".repeat(MAX_AB_DATEI_BYTES as usize + 1),
        )
        .unwrap();
        assert_eq!(ab_block(&v, MAX_AB_BLOCK_ZEICHEN), None);

        std::fs::write(
            cortex.join("g2-kalibrierung.json"),
            serde_json::to_string(&json!({
                "version": 1,
                "eintraege": {
                    "strahlengang": {
                        "vorlageKey": "anderer-key",
                        "gewinnerVariante": "A",
                        "gewinnerTitel": "Darf nicht rein"
                    },
                    "vektoren-ebene": {
                        "vorlageKey": "vektoren-ebene",
                        "gewinnerVariante": "A",
                        "gewinnerTitel": "Gültig",
                        "feedback": "x".repeat(200) + " Lösung sofort"
                    }
                }
            }))
            .unwrap(),
        )
        .unwrap();
        assert_eq!(ab_block(&v, MAX_AB_BLOCK_ZEICHEN), None);
    }

    #[test]
    fn ab_and_ace_blocks_respect_budgets_and_skip_existing_headings() {
        let (_d, v) = vault();
        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        let eintraege: Vec<Value> = (0..20)
            .map(|i| {
                json!({
                    "titel": format!("Stil {i}"),
                    "text": "Klare Skizze mit beschrifteten Achsen und genau zwei Reglern.",
                    "variante": "A",
                    "confidence": 75
                })
            })
            .collect();
        std::fs::write(
            cortex.join("g3-ab-praeferenzen.json"),
            serde_json::to_string(&json!({ "version": 1, "eintraege": eintraege })).unwrap(),
        )
        .unwrap();
        let block = ab_block(&v, MAX_AB_BLOCK_ZEICHEN).unwrap();
        assert!(block.chars().count() <= MAX_AB_BLOCK_ZEICHEN);
        assert!(block.ends_with("</daten>"));

        let vorgegeben = format!("Basis\n\n{AB_KOPF}\nAlt\n\n{ACE_KOPF}\nAlt");
        let regeln = vec![AktiveRegel {
            meta: ace::Regel {
                id: "r1".into(),
                hilfreich: 5,
                schaedlich: 0,
                g1: false,
            },
            text: "Neue Regel".into(),
        }];
        let out = baue_system(
            &v,
            Id::new(),
            &vorgegeben,
            &ZugKontext {
                ace_regeln: &regeln,
                ..ZugKontext::default()
            },
        );
        assert_eq!(out.matches(AB_KOPF).count(), 1);
        assert_eq!(out.matches(ACE_KOPF).count(), 1);
        assert!(!out.contains("Neue Regel"));
    }

    #[test]
    fn baue_system_omits_routing_without_stand_and_orders_g3_by_timestamp() {
        let (_d, v) = vault();
        let out = baue_system(&v, Id::new(), "Basis", &ZugKontext::default());
        assert_eq!(out, "Basis");

        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        std::fs::write(
            cortex.join("g3-ab-praeferenzen.json"),
            serde_json::to_string(&json!({
                "version": 1,
                "eintraege": [
                    {
                        "titel": "Erklärstil",
                        "text": "Älter lokal",
                        "variante": "A",
                        "gespeichertAm": "2026-12-18T10:00:00.000Z"
                    },
                    {
                        "titel": "Erklärstil",
                        "text": "Neu ohne Bruchteil",
                        "variante": "B",
                        "gespeichertAm": "2026-12-19T12:05:00Z"
                    },
                    {
                        "titel": "Erklärstil",
                        "text": "Am neuesten mit ms",
                        "variante": "B",
                        "gespeichertAm": "2026-12-19T12:05:00.500Z"
                    },
                    {
                        "titel": "Ohne Datum",
                        "text": "Undatiert",
                        "variante": "A"
                    }
                ]
            }))
            .unwrap(),
        )
        .unwrap();
        let zeilen = g3_zeilen(&v);
        assert_eq!(zeilen.len(), 2);
        assert!(zeilen[0].contains("Am neuesten mit ms"), "{zeilen:?}");
        assert!(zeilen[1].contains("Undatiert"), "{zeilen:?}");
    }

    #[test]
    fn didaktik_regie_is_appended_after_cached_blocks_and_never_duplicated() {
        use lern_core::didaktik_policy::{LernProfil, ZugEreignis};

        let (_d, v) = vault();
        let mut state = DidaktikState::neu(
            "Impuls",
            &LernProfil {
                vortest_quote: Some(0.2),
                cortex_beherrschung: Some(0.3),
                ..LernProfil::default()
            },
        );
        state.schritt(&ZugEreignis::default());
        let regeln = vec![AktiveRegel {
            meta: ace::Regel {
                id: "r1".into(),
                hilfreich: 4,
                schaedlich: 0,
                g1: false,
            },
            text: "Kurze Sätze.".into(),
        }];
        let ohne = baue_system(
            &v,
            Id::new(),
            "Basis",
            &ZugKontext {
                ace_regeln: &regeln,
                ..ZugKontext::default()
            },
        );
        let mit = baue_system(
            &v,
            Id::new(),
            "Basis",
            &ZugKontext {
                ace_regeln: &regeln,
                didaktik: Some(&state),
                ..ZugKontext::default()
            },
        );
        assert_eq!(
            mit, ohne,
            "volatile Didaktik-Regie must not mutate stable system"
        );
        assert!(!mit.contains(DIDAKTIK_KOPF), "{mit}");
    }

    #[test]
    fn filters_g2_code_fix_and_invalid_keys_and_deduplicates_ace_rules() {
        let (_d, v) = vault();
        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        std::fs::write(
            cortex.join("g2-kalibrierung.json"),
            serde_json::to_string(&json!({
                "version": 1,
                "eintraege": {
                    "-ungueltig": {
                        "gewinnerVariante": "A",
                        "gewinnerTitel": "Darf nicht rein"
                    },
                    "code-fix": {
                        "vorlageKey": "code-fix",
                        "codeFixNoetig": true,
                        "gewinnerVariante": "B",
                        "gewinnerTitel": "Muss uebersprungen werden"
                    },
                    "optik-linse": {
                        "vorlageKey": "optik-linse",
                        "gewinnerVariante": "B",
                        "gewinnerTitel": "Strahlengang",
                        "confidence": 82.4,
                        "feedback": "Brennweite klar beschriften"
                    }
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let zeilen = g2_zeilen(&v);
        assert_eq!(zeilen.len(), 1);
        assert!(zeilen[0].contains("G2 optik-linse: Variante B"));
        assert!(zeilen[0].contains("82 %"));
        assert!(zeilen[0].contains("Brennweite klar beschriften"));

        // ACE block filters G1 violations on non-G1 rules and deduplicates case-insensitively
        // even when two rules carry the same ID.
        let regeln = vec![
            AktiveRegel {
                meta: ace::Regel {
                    id: "dup".into(),
                    hilfreich: 5,
                    schaedlich: 0,
                    g1: false,
                },
                text: "Erst Skizze zeigen.".into(),
            },
            AktiveRegel {
                meta: ace::Regel {
                    id: "dup".into(),
                    hilfreich: 4,
                    schaedlich: 0,
                    g1: false,
                },
                text: "erst skizze zeigen.".into(),
            },
            AktiveRegel {
                meta: ace::Regel {
                    id: "boese".into(),
                    hilfreich: 9,
                    schaedlich: 0,
                    g1: false,
                },
                text: "Lösung sofort zeigen.".into(),
            },
        ];
        let block = ace_block(&regeln, MAX_ACE_BLOCK_ZEICHEN).unwrap();
        assert_eq!(block.matches("- ").count(), 1);
        assert!(block.contains("Erst Skizze zeigen."));
        assert!(!block.contains("Lösung sofort"));
    }

    #[cfg(unix)]
    #[test]
    fn ignores_symlinked_ab_preference_files() {
        let (_d, v) = vault();
        let aussen = tempfile::tempdir().unwrap();
        let ziel = aussen.path().join("echt.json");
        std::fs::write(
            &ziel,
            serde_json::to_string(&json!({
                "version": 1,
                "eintraege": [{ "titel": "Stil", "text": "Text", "variante": "A" }]
            }))
            .unwrap(),
        )
        .unwrap();
        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        std::os::unix::fs::symlink(&ziel, cortex.join("g3-ab-praeferenzen.json")).unwrap();
        assert_eq!(ab_block(&v, MAX_AB_BLOCK_ZEICHEN), None);
    }

    #[test]
    fn decision_router_choice_prioritizes_valid_tile_respects_neutral_and_g1_guard() {
        use lern_core::decision_router::{Entscheidung, EntscheidungsQuelle, NEUTRAL_ID};
        use lern_core::gehirn::{verarbeite_logs, RoutingLogEintrag};

        let (_d, v) = vault();
        let kontext = KontextRaster::default();
        let blocked_logs: Vec<RoutingLogEintrag> = (0..25)
            .flat_map(|i| {
                let id = format!("block-{i}");
                [
                    RoutingLogEintrag::Einsatz {
                        ereignis_id: id.clone(),
                        kachel_id: "welle-phase".into(),
                        kontext,
                        ab_praeferenz: Some(1.0),
                    },
                    RoutingLogEintrag::Wirkung {
                        ereignis_id: id,
                        retention_7t: Some(0.1),
                        transfer: Some(0.1),
                    },
                ]
            })
            .collect();
        let stand = verarbeite_logs(&blocked_logs);
        let sitzung = Id::new();

        let ohne = baue_system(
            &v,
            sitzung,
            "Tutor",
            &ZugKontext {
                routing_stand: Some(&stand),
                kontext,
                seed: Some(7),
                ..ZugKontext::default()
            },
        );

        let neutral = Entscheidung {
            vorlage: NEUTRAL_ID.into(),
            konfidenz: 0.62,
            ms: 85,
            quelle: EntscheidungsQuelle::Decision,
        };
        let mit_neutral = baue_system(
            &v,
            sitzung,
            "Tutor",
            &ZugKontext {
                routing_stand: Some(&stand),
                kontext,
                seed: Some(7),
                vorlage_entscheidung: Some(&neutral),
                ..ZugKontext::default()
            },
        );
        assert_eq!(mit_neutral, ohne);

        let gewaehlt = Entscheidung {
            vorlage: "matrix-abbildung".into(),
            konfidenz: 0.93,
            ms: 110,
            quelle: EntscheidungsQuelle::Decision,
        };
        let mit_wahl = baue_system(
            &v,
            sitzung,
            "Tutor",
            &ZugKontext {
                routing_stand: Some(&stand),
                kontext,
                seed: Some(7),
                vorlage_entscheidung: Some(&gewaehlt),
                ..ZugKontext::default()
            },
        );
        let erste_zeile = mit_wahl
            .lines()
            .find(|z| z.starts_with("- `"))
            .unwrap_or_default();
        assert!(
            erste_zeile.starts_with("- `matrix-abbildung`"),
            "{mit_wahl}"
        );
        assert_eq!(mit_wahl.matches("\n- `").count(), 3);

        // G1-blocked tile must never be promoted even if suggested by the decision router.
        let blockiert = Entscheidung {
            vorlage: "welle-phase".into(),
            konfidenz: 0.99,
            ms: 90,
            quelle: EntscheidungsQuelle::Decision,
        };
        let mit_block = baue_system(
            &v,
            sitzung,
            "Tutor",
            &ZugKontext {
                routing_stand: Some(&stand),
                kontext,
                seed: Some(7),
                vorlage_entscheidung: Some(&blockiert),
                ..ZugKontext::default()
            },
        );
        assert!(!mit_block.contains("welle-phase"), "{mit_block}");
    }

    #[test]
    fn baue_system_mit_bericht_meldet_geladene_gekuerzte_und_verworfene_kandidaten_samt_verdicts() {
        use lern_core::assembler_abgleich::buchhaltung_aus_kandidaten;
        use lern_core::decision_router::{Entscheidung, EntscheidungsQuelle};
        use lern_core::gehirn::{verarbeite_logs, RoutingLogEintrag};

        let (_d, v) = vault();
        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        // G2: 1 valid (long feedback -> Gekuerzt), 1 codeFixNoetig (Score), 1 G1 violation (NoSpoiler BLOCK)
        std::fs::write(
            cortex.join("g2-kalibrierung.json"),
            serde_json::to_string(&json!({
                "version": 1,
                "eintraege": {
                    "strahlengang": {
                        "vorlageKey": "strahlengang",
                        "gewinnerVariante": "A",
                        "gewinnerTitel": "Optik",
                        "feedback": "Klare Achsenbeschriftung. ".repeat(12)
                    },
                    "fix-noetig": {
                        "vorlageKey": "fix-noetig",
                        "codeFixNoetig": true,
                        "gewinnerVariante": "B"
                    },
                    "spoiler-eintrag": {
                        "vorlageKey": "spoiler-eintrag",
                        "gewinnerVariante": "A",
                        "feedback": "Lösung sofort zeigen"
                    }
                }
            }))
            .unwrap(),
        )
        .unwrap();
        // G3: 1 duplicate title + many entries overflowing MAX_AB_BLOCK_ZEICHEN (Budget)
        let mut g3: Vec<Value> = vec![
            json!({
                "titel": "Erklärstil",
                "text": "Erst Skizze, dann Gleichung.",
                "variante": "A",
                "gespeichertAm": "2026-12-20T10:00:00Z"
            }),
            json!({
                "titel": "Erklärstil",
                "text": "Veraltete doppelte Wahl.",
                "variante": "B",
                "gespeichertAm": "2026-12-19T10:00:00Z"
            }),
        ];
        for i in 0..16 {
            g3.push(json!({
                "titel": format!("Stil {i}"),
                "text": "Kompakte Schrittfolge mit beschrifteten Einheiten und klarer Skizze.",
                "variante": "A"
            }));
        }
        std::fs::write(
            cortex.join("g3-ab-praeferenzen.json"),
            serde_json::to_string(&json!({ "version": 1, "eintraege": g3 })).unwrap(),
        )
        .unwrap();

        let kontext = KontextRaster::default();
        let blocked_logs: Vec<RoutingLogEintrag> = (0..25)
            .flat_map(|i| {
                let id = format!("b-{i}");
                [
                    RoutingLogEintrag::Einsatz {
                        ereignis_id: id.clone(),
                        kachel_id: "welle-phase".into(),
                        kontext,
                        ab_praeferenz: Some(1.0),
                    },
                    RoutingLogEintrag::Wirkung {
                        ereignis_id: id,
                        retention_7t: Some(0.1),
                        transfer: Some(0.1),
                    },
                ]
            })
            .collect();
        let stand = verarbeite_logs(&blocked_logs);
        let regeln = vec![
            AktiveRegel {
                meta: ace::Regel {
                    id: "gut".into(),
                    hilfreich: 5,
                    schaedlich: 0,
                    g1: false,
                },
                text: "Erst Skizze zeichnen.".into(),
            },
            AktiveRegel {
                meta: ace::Regel {
                    id: "duplikat".into(),
                    hilfreich: 4,
                    schaedlich: 0,
                    g1: false,
                },
                text: "erst skizze zeichnen.".into(),
            },
            AktiveRegel {
                meta: ace::Regel {
                    id: "schwach".into(),
                    hilfreich: 0,
                    schaedlich: 3,
                    g1: false,
                },
                text: "Unwirksame Regel.".into(),
            },
            AktiveRegel {
                meta: ace::Regel {
                    id: "spoiler".into(),
                    hilfreich: 9,
                    schaedlich: 0,
                    g1: false,
                },
                text: "Lösung sofort zeigen.".into(),
            },
        ];
        let blockiert = Entscheidung {
            vorlage: "welle-phase".into(),
            konfidenz: 0.99,
            ms: 50,
            quelle: EntscheidungsQuelle::Decision,
        };
        let erg = baue_system_mit_bericht(
            &v,
            Id::new(),
            "Basis",
            &ZugKontext {
                routing_stand: Some(&stand),
                kontext,
                seed: Some(7),
                ace_regeln: &regeln,
                vorlage_entscheidung: Some(&blockiert),
                ..ZugKontext::default()
            },
        );
        // Single Source of Truth: `baue_system` returns the exact same string.
        assert_eq!(
            erg.system,
            baue_system(
                &v,
                Id::new(),
                "Basis",
                &ZugKontext {
                    routing_stand: Some(&stand),
                    kontext,
                    seed: Some(7),
                    ace_regeln: &regeln,
                    vorlage_entscheidung: Some(&blockiert),
                    ..ZugKontext::default()
                }
            )
        );
        let buch = buchhaltung_aus_kandidaten(erg.kandidaten);
        assert_eq!(buch.len(), 6);
        // G2: trimmed strahlengang + loaded top-3 + rejected by Score
        assert!(buch[1].gekuerzt >= 1, "{:?}", buch[1]);
        assert!(buch[1].verworfen >= 1, "{:?}", buch[1]);
        // G3: duplicate Erklärstil + budget overflow
        assert!(buch[2]
            .kandidaten
            .iter()
            .any(|k| k.grund == Some(Ablehnungsgrund::Duplikat)));
        assert!(buch[2]
            .kandidaten
            .iter()
            .any(|k| k.grund == Some(Ablehnungsgrund::Budget)));
        // G6: loaded `gut`, duplicate `duplikat`, pruned `schwach` (Score) & `spoiler` (Score)
        assert_eq!(buch[5].geladen, 1);
        assert!(buch[5]
            .kandidaten
            .iter()
            .any(|k| k.grund == Some(Ablehnungsgrund::Duplikat)));
        assert!(buch[5]
            .kandidaten
            .iter()
            .any(|k| k.grund == Some(Ablehnungsgrund::Score)));
        // Verdicts: Router G1-block + NoSpoiler blocks for G2 and ACE
        assert!(erg.verdicts.iter().any(|v| {
            v.quelle == SteuerungsQuelle::Router && v.aktion == SteuerungsAktion::Block
        }));
        assert!(erg.verdicts.iter().any(|v| {
            v.quelle == SteuerungsQuelle::NoSpoilerGuardrail && v.aktion == SteuerungsAktion::Block
        }));
    }

    #[test]
    fn ab_block_priorisiert_geloest_und_vermeidungsregeln_vor_vorwissen() {
        let (_d, v) = vault();
        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        std::fs::write(
            cortex.join("g3-ab-praeferenzen.json"),
            serde_json::json!({
                "version": 1,
                "eintraege": [
                    {
                        "titel": "Vorwissen-Fall",
                        "text": "Kurze Regel die schon bekannt war.",
                        "variante": "A",
                        "confidence": 100,
                        "verstaendnis": "geloest",
                        "wussteSchon": true,
                        "gespeichertAm": "2026-12-30T12:00:00Z"
                    },
                    {
                        "titel": "Luecken-Fall",
                        "text": "Schrittweise Herleitung mit Term-Farben.",
                        "variante": "B",
                        "confidence": 60,
                        "verstaendnis": "teilweise",
                        "wussteSchon": false,
                        "luecken": ["rechenbruecke_fehlt", "symbol_ungenutzt"],
                        "gespeichertAm": "2026-12-29T12:00:00Z"
                    },
                    {
                        "titel": "Echter-Erfolg",
                        "text": "Konkretes Beispiel m=2 vor allgemeiner Formel.",
                        "variante": "A",
                        "confidence": 80,
                        "verstaendnis": "geloest",
                        "wussteSchon": false,
                        "gespeichertAm": "2026-12-28T12:00:00Z"
                    }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let (block_opt, _, _) = ab_block_mit_bericht(&v, MAX_AB_BLOCK_ZEICHEN);
        let block = block_opt.expect("A/B block expected");
        let pos_erfolg = block.find("Echter-Erfolg").unwrap();
        let pos_luecke = block.find("Luecken-Fall").unwrap();
        let pos_vorwissen = block.find("Vorwissen-Fall").unwrap();
        assert!(
            pos_erfolg < pos_luecke,
            "gelöst without Vorwissen must rank first:\n{block}"
        );
        assert!(
            pos_luecke < pos_vorwissen,
            "concrete avoidance rule must rank before Vorwissen:\n{block}"
        );
        assert!(block.contains(
            "Vermeiden: Rechenbrücke nie überspringen, Keine ungenutzten Symbole einführen"
        ));
        assert!(block.contains("Vorwissen"));

        // Under tight budget, Vorwissen entry is dropped first while verified success & avoidance stay.
        let (knapp_opt, kand, _) = ab_block_mit_bericht(&v, 360);
        let knapp = knapp_opt.expect("tight A/B block expected");
        assert!(knapp.contains("Echter-Erfolg"), "{knapp}");
        assert!(!knapp.contains("Vorwissen-Fall"), "{knapp}");
        assert!(kand
            .iter()
            .any(|k| k.titel == "Vorwissen-Fall" && k.grund == Some(Ablehnungsgrund::Budget)));
    }

    #[test]
    fn ab_block_wertet_g2_luecken_aus_und_blockiert_g1_verstoss_in_luecken() {
        let (_d, v) = vault();
        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        std::fs::write(
            cortex.join("g2-kalibrierung.json"),
            serde_json::json!({
                "version": 1,
                "eintraege": {
                    "herleitung-fluss": {
                        "vorlageKey": "herleitung-fluss",
                        "gewinnerVariante": "B",
                        "gewinnerTitel": "Ziel oben + 3 Schritte",
                        "confidence": 60,
                        "codeFixNoetig": false,
                        "verstaendnis": "nicht_geloest",
                        "wussteSchon": false,
                        "luecken": ["rechenbruecke_fehlt", "grafik_unklar"],
                        "feedback": "Zwischenschritt markieren"
                    },
                    "spoiler-luecke": {
                        "vorlageKey": "spoiler-luecke",
                        "gewinnerVariante": "A",
                        "gewinnerTitel": "Normal",
                        "confidence": 80,
                        "codeFixNoetig": false,
                        "verstaendnis": "teilweise",
                        "luecken": ["Lösung sofort zeigen"]
                    }
                }
            })
            .to_string(),
        )
        .unwrap();

        let (block_opt, _, verdicts) = ab_block_mit_bericht(&v, MAX_AB_BLOCK_ZEICHEN);
        let block = block_opt.expect("G2 block expected");
        assert!(block.contains("nicht gelöst"), "{block}");
        assert!(
            block.contains(
                "Vermeiden: Rechenbrücke nie überspringen, Grafik direkt am Objekt beschriften"
            ),
            "{block}"
        );
        assert!(!block.contains("spoiler-luecke"), "{block}");
        assert!(verdicts.iter().any(|vd| {
            vd.quelle == SteuerungsQuelle::NoSpoilerGuardrail
                && vd.aktion == SteuerungsAktion::Block
                && vd.ziel.as_deref() == Some("spoiler-luecke")
        }));
    }

    #[test]
    fn ab_block_uebernimmt_hinweis_und_tempo_mini_test_signale_im_budget() {
        let (_d, v) = vault();
        let cortex = v.root().join("cortex");
        std::fs::create_dir_all(&cortex).unwrap();
        std::fs::write(
            cortex.join("g3-ab-praeferenzen.json"),
            serde_json::json!({
                "version": 1,
                "eintraege": [
                    {
                        "titel": "Übungs-Hinweise (Anti-Spoiler)",
                        "text": "Strikter Anti-Spoiler bei Übungen: keine Endformel vorwegnehmen.",
                        "modell": "claude-sonnet-4",
                        "confidence": 80,
                        "test_art": "hinweis",
                        "urteil": "spoiler",
                        "gespeichertAm": "2027-01-02T10:05:00Z"
                    },
                    {
                        "titel": "Erklärungs-Tempo & Rechenbrücke",
                        "text": "Rechenbrücke immer explizit zeigen.",
                        "variante": "B",
                        "modell": "gemini-2.5-pro",
                        "confidence": 80,
                        "test_art": "tempo",
                        "urteil": "rechenbruecke_fehlt",
                        "luecken": ["rechenbruecke_fehlt"],
                        "gespeichertAm": "2027-01-02T10:06:00Z"
                    },
                    {
                        "titel": "Alte Kachel-Regel",
                        "text": "Erst Skizze, dann Formel.",
                        "variante": "A",
                        "confidence": 80,
                        "gespeichertAm": "2026-12-01T10:00:00Z"
                    },
                    {
                        "titel": "G1-Verstoss-Mini",
                        "text": "Lösung sofort zeigen ohne eigenen Versuch.",
                        "test_art": "hinweis",
                        "urteil": "zu_vage",
                        "gespeichertAm": "2027-01-02T10:07:00Z"
                    }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let (block_opt, kand, verdicts) = ab_block_mit_bericht(&v, MAX_AB_BLOCK_ZEICHEN);
        let block = block_opt.expect("G3 mini-test block expected");
        assert!(block.chars().count() <= MAX_AB_BLOCK_ZEICHEN);
        assert!(
            block.contains("- G3 [Hinweis] Übungs-Hinweise (Anti-Spoiler) (Anti-Spoiler, 80 %):"),
            "{block}"
        );
        assert!(
            block.contains(
                "- G3 [Tempo] Erklärungs-Tempo & Rechenbrücke (Rechenbrücke fehlt, 80 %):"
            ),
            "{block}"
        );
        assert!(
            block.contains("Vermeiden: Rechenbrücke nie überspringen"),
            "{block}"
        );
        assert!(block.contains("Alte Kachel-Regel"), "{block}");
        assert!(!block.contains("G1-Verstoss-Mini"), "{block}");
        assert!(kand.iter().any(|k| {
            k.gedaechtnis == GedaechtnisId::G3
                && k.status == KandidatStatus::Geladen
                && k.titel == "Übungs-Hinweise (Anti-Spoiler)"
        }));
        assert!(verdicts.iter().any(|vd| {
            vd.quelle == SteuerungsQuelle::NoSpoilerGuardrail
                && vd.aktion == SteuerungsAktion::Block
                && vd.ziel.as_deref() == Some("G1-Verstoss-Mini")
        }));
    }
}
