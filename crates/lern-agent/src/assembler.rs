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

use lern_core::decision_router::Entscheidung;
use lern_core::dialog::datenblock;
use lern_core::didaktik_policy::{DidaktikState, REGIE_KOPF};
use lern_core::gehirn::{KontextRaster, RoutingStand};
use lern_core::{Id, Vault};
use serde_json::Value;

use crate::{ace, kacheln};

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
    let mut out = system.to_string();
    let mut genutzt = 0usize;
    if let Some(stand) = kontext.routing_stand {
        let baseline = kontext.baseline.unwrap_or(kacheln::STANDARD_BASELINE);
        let seed = kontext
            .seed
            .unwrap_or_else(|| kacheln::sitzungs_seed(sitzung));
        let vorwahl = kontext.vorlage_entscheidung.map(|e| e.vorlage.as_str());
        let nach_kacheln = kacheln::system_mit_kacheln_und_vorwahl(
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
        }
    }

    if !kacheln::hat_abschnitt(&out, AB_KOPF) {
        let sep = if out.is_empty() { 0 } else { 2 };
        let budget = MAX_AB_BLOCK_ZEICHEN.min(MAX_ZUSATZ_ZEICHEN.saturating_sub(genutzt + sep));
        if let Some(block) = ab_block(vault, budget) {
            genutzt += sep + block.chars().count();
            haenge_an(&mut out, &block);
        }
    }

    if !kontext.ace_regeln.is_empty() && !kacheln::hat_abschnitt(&out, ACE_KOPF) {
        let sep = if out.is_empty() { 0 } else { 2 };
        let budget = MAX_ACE_BLOCK_ZEICHEN.min(MAX_ZUSATZ_ZEICHEN.saturating_sub(genutzt + sep));
        if let Some(block) = ace_block(kontext.ace_regeln, budget) {
            haenge_an(&mut out, &block);
        }
    }

    // Appended last so earlier cached blocks stay byte-identical and A/B rules cannot starve it.
    if let Some(didaktik) = kontext.didaktik {
        if !kacheln::hat_abschnitt(&out, DIDAKTIK_KOPF) {
            haenge_an(&mut out, &didaktik.system_regie());
        }
    }

    out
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

/// Reads calibrated G2 winners from the Vault, sorted deterministically by template key.
/// Entries flagged `codeFixNoetig`, missing a winner variant, or violating G1 are skipped.
fn g2_zeilen(vault: &Vault) -> Vec<String> {
    let Some(root) = lies_json_objekt(vault, G2_KALIBRIERUNG_DATEI) else {
        return Vec::new();
    };
    let Some(eintraege) = root.get("eintraege").and_then(Value::as_object) else {
        return Vec::new();
    };
    let sortiert: BTreeMap<&str, &Value> = eintraege.iter().map(|(k, v)| (k.as_str(), v)).collect();
    let mut zeilen = Vec::new();
    for (map_key, val) in sortiert {
        let Some(obj) = val.as_object() else {
            continue;
        };
        if obj.get("codeFixNoetig").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let key = match obj
            .get("vorlageKey")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(k) if k == map_key => k,
            Some(_) => continue,
            None => map_key,
        };
        if !gueltiger_vorlage_key(key) {
            continue;
        }
        let Some(variante) = gueltige_variante(obj.get("gewinnerVariante")) else {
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
        // Check full raw text before truncation so a long entry cannot hide a G1 violation.
        if ace::verstoesst_gegen_g1(raw_titel) || ace::verstoesst_gegen_g1(raw_feedback) {
            continue;
        }
        let titel = eine_zeile_kuerzen(raw_titel, MAX_G2_TITEL_ZEICHEN);
        let feedback = eine_zeile_kuerzen(raw_feedback, MAX_AB_EINTRAG_TEXT);
        let conf = confidence_text(obj.get("confidence"));
        let mut zeile = format!("- G2 {key}: Variante {variante}");
        if !titel.is_empty() {
            zeile.push_str(&format!(" („{titel}“{conf})"));
        } else if !conf.is_empty() {
            zeile.push_str(&format!(" ({})", conf.trim_start_matches(", ")));
        }
        if !feedback.is_empty() {
            zeile.push_str(&format!(" — {feedback}"));
        }
        zeilen.push(zeile);
    }
    zeilen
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
fn g3_zeilen(vault: &Vault) -> Vec<String> {
    let Some(root) = lies_json_objekt(vault, G3_PRAEFERENZEN_DATEI) else {
        return Vec::new();
    };
    let Some(eintraege) = root.get("eintraege").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut sortiert: Vec<&Value> = eintraege.iter().collect();
    sortiert.sort_by(|a, b| g3_zeit(b).cmp(&g3_zeit(a)));
    let mut gesehen = BTreeSet::new();
    let mut zeilen = Vec::new();
    for val in sortiert {
        let Some(obj) = val.as_object() else {
            continue;
        };
        let Some(variante) = gueltige_variante(obj.get("variante")) else {
            continue;
        };
        let raw_titel = obj.get("titel").and_then(Value::as_str).unwrap_or_default();
        let raw_text = obj.get("text").and_then(Value::as_str).unwrap_or_default();
        let raw_feedback = obj
            .get("feedback")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let text_voll = eine_zeile(raw_text);
        if text_voll.is_empty() {
            continue;
        }
        if ace::verstoesst_gegen_g1(raw_titel)
            || ace::verstoesst_gegen_g1(raw_text)
            || ace::verstoesst_gegen_g1(raw_feedback)
        {
            continue;
        }
        let titel_voll = eine_zeile(raw_titel);
        let dedupe_key = if titel_voll.is_empty() {
            text_voll.to_lowercase()
        } else {
            titel_voll.to_lowercase()
        };
        if !gesehen.insert(dedupe_key) {
            continue;
        }
        let titel = eine_zeile_kuerzen(&titel_voll, MAX_G2_TITEL_ZEICHEN);
        let text = eine_zeile_kuerzen(&text_voll, MAX_AB_EINTRAG_TEXT);
        let conf = confidence_text(obj.get("confidence"));
        if titel.is_empty() {
            zeilen.push(format!("- G3 (Variante {variante}{conf}): {text}"));
        } else {
            zeilen.push(format!("- G3 {titel} (Variante {variante}{conf}): {text}"));
        }
    }
    zeilen
}

fn ab_block(vault: &Vault, budget: usize) -> Option<String> {
    let g2 = g2_zeilen(vault);
    let g3 = g3_zeilen(vault);
    if g2.is_empty() && g3.is_empty() {
        return None;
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
    for z in kandidaten {
        zeilen.push(z.as_str());
        let block = format!("{kopf}{}", datenblock("ab_wahlen", &zeilen.join("\n")));
        if block.chars().count() > budget {
            zeilen.pop();
            break;
        }
        fertig = Some(block);
    }
    fertig
}

fn ace_block(regeln: &[AktiveRegel], budget: usize) -> Option<String> {
    let zulassig: Vec<&AktiveRegel> = regeln
        .iter()
        .filter(|r| {
            !r.meta.id.trim().is_empty()
                && !r.text.trim().is_empty()
                && (r.meta.g1 || !ace::verstoesst_gegen_g1(&r.text))
        })
        .collect();
    if zulassig.is_empty() {
        return None;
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
    let (behalten, _) = ace::prune(metas, MAX_ACE_REGELN);
    let mut gesehen = BTreeSet::new();
    let mut block = format!("{ACE_KOPF}\n");
    let mut anzahl = 0usize;
    for m in behalten {
        let Ok(idx) = m.id.parse::<usize>() else {
            continue;
        };
        let text = eine_zeile_kuerzen(&zulassig[idx].text, MAX_AB_EINTRAG_TEXT);
        if text.is_empty() || !gesehen.insert(text.to_lowercase()) {
            continue;
        }
        let zeile = if anzahl == 0 {
            format!("- {text}")
        } else {
            format!("\n- {text}")
        };
        if block.chars().count() + zeile.chars().count() > budget {
            break;
        }
        block.push_str(&zeile);
        anzahl += 1;
    }
    (anzahl > 0).then_some(block)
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
        assert!(mit.starts_with(&ohne), "prefix must stay cache-identical");
        assert_eq!(mit.matches(DIDAKTIK_KOPF).count(), 1);
        assert!(
            mit.contains("Phase 1/5") && mit.contains("gesperrt"),
            "{mit}"
        );

        let doppelt = baue_system(
            &v,
            Id::new(),
            &mit,
            &ZugKontext {
                didaktik: Some(&state),
                ..ZugKontext::default()
            },
        );
        assert_eq!(doppelt.matches(DIDAKTIK_KOPF).count(), 1);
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
}
