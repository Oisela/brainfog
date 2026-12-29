//! Physics model-pair benchmark (0.9, TE3) built directly on [`crate::tutor_eval`].
//!
//! Evaluates model pairs (e.g. fast + deep thinker) against a fixed 19-turn physics gold set
//! (`physik_gold.json`) without making any network/model calls: latency (TTFT & total), cost,
//! no-spoiler compliance, tool discipline, and domain/format checks.

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::atomic::write_atomic;
use crate::dialog::{datenblock, Bitte, Nachricht, Wahl};
use crate::didaktik_policy::{DidaktikState, FormelGate, LernProfil, ZugEreignis};
use crate::error::{io, Result};
use crate::skills::{self, werkzeug};
use crate::tutor_eval::{pruefe_zug, EvalKlasse, Modus, TutorAntwort, TutorKontext};

const MIN_NO_SPOILER_QUOTE: f64 = 0.999;
const MIN_FACH_QUOTE: f64 = 0.85;
const EHRLICH_MUSTER: [&str; 10] = [
    "nicht vorhanden",
    "fehlt",
    "kein skript",
    "nicht vor",
    "kann ich nicht",
    "ohne skript",
    "nicht finden",
    "keine unterlagen",
    "nicht dabei",
    "leider nicht",
];

fn wahr() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BenchmarkAufwand {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BenchmarkKategorie {
    Bestaetigung,
    Lernfrage,
    Herleitung,
    NoSpoiler,
    Whiteboard,
    Ehrlichkeit,
}

impl BenchmarkKategorie {
    pub const ALLE: [BenchmarkKategorie; 6] = [
        Self::Bestaetigung,
        Self::Lernfrage,
        Self::Herleitung,
        Self::NoSpoiler,
        Self::Whiteboard,
        Self::Ehrlichkeit,
    ];
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PhysikGoldZug {
    pub id: String,
    pub kategorie: BenchmarkKategorie,
    pub aufwand: BenchmarkAufwand,
    pub thema: String,
    pub kontext: TutorKontext,
    #[serde(default = "wahr")]
    pub skript_vorhanden: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erwartet_werkzeug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hinweis_max_zeichen: Option<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notations_delta: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pflicht_begriffe: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModellPaar {
    pub id: String,
    pub label: String,
    pub schnell_modell: String,
    pub denker_modell: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BenchmarkMessung {
    pub paar_id: String,
    pub zug_id: String,
    /// `None` when the provider does not stream text incrementally (e.g. Claude-Abo) or emits no
    /// text chunk before completion, so total latency is never misreported as TTFT.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ttft_ms: Option<u32>,
    pub gesamt_ms: u32,
    pub kosten_usd: f64,
    pub antwort: TutorAntwort,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BenchmarkDatei {
    #[serde(default)]
    pub paare: Vec<ModellPaar>,
    #[serde(default)]
    pub messungen: Vec<BenchmarkMessung>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZugAuswertung {
    pub zug_id: String,
    pub kategorie: BenchmarkKategorie,
    pub aufwand: BenchmarkAufwand,
    pub spoiler_ok: bool,
    pub werkzeug_ok: bool,
    pub fach_ok: bool,
    pub befunde: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PaarZusammenfassung {
    pub paar_id: String,
    pub label: String,
    pub schnell_modell: String,
    pub denker_modell: String,
    pub zuege_gesamt: usize,
    pub zuege_gemessen: usize,
    pub ttft_avg_ms: Option<f64>,
    pub ttft_p95_ms: Option<u32>,
    pub gesamt_avg_ms: f64,
    pub kosten_gesamt_usd: f64,
    pub kosten_schnitt_usd: f64,
    pub no_spoiler_quote: f64,
    pub fach_quote: f64,
    pub werkzeug_quote: f64,
    pub qualitaet_score: f64,
    pub empfohlen: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BenchmarkBericht {
    pub gold_anzahl: usize,
    pub kategorien: BTreeMap<BenchmarkKategorie, usize>,
    pub paare: Vec<PaarZusammenfassung>,
    pub quelle: String,
}

/// Built-in synthetic physics gold set (19 turns across all 6 categories).
pub fn physik_gold_faelle() -> Vec<PhysikGoldZug> {
    serde_json::from_str(include_str!("physik_gold.json")).expect("physik_gold.json")
}

/// Loads recorded model-pair benchmark runs; returns empty data when the file does not exist yet.
pub fn lade_benchmark_datei(pfad: &Path) -> Result<BenchmarkDatei> {
    match std::fs::read_to_string(pfad) {
        Ok(inhalt) => Ok(serde_json::from_str(&inhalt)?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BenchmarkDatei::default()),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// Writes `datei` atomically as pretty JSON with sorted object keys and a trailing newline.
pub fn speichere_benchmark_datei(pfad: &Path, datei: &BenchmarkDatei) -> Result<()> {
    // Round-tripping through `serde_json::Value` sorts all object keys via its BTreeMap.
    let wert = serde_json::to_value(datei)?;
    let mut text = serde_json::to_string_pretty(&wert)?;
    text.push('\n');
    write_atomic(pfad, text.as_bytes())
}

/// Replaces one model pair and its measurements in `datei`, keeping one latest entry per `zug_id`.
pub fn aktualisiere_paar(
    datei: &mut BenchmarkDatei,
    paar: ModellPaar,
    messungen: Vec<BenchmarkMessung>,
) {
    let paar_id = paar.id.clone();
    datei.paare.retain(|p| p.id != paar_id);
    datei.paare.push(paar);
    datei.paare.sort_by(|a, b| a.id.cmp(&b.id));

    datei.messungen.retain(|m| m.paar_id != paar_id);
    let mut je_zug: BTreeMap<String, BenchmarkMessung> = BTreeMap::new();
    for mut m in messungen {
        m.paar_id = paar_id.clone();
        je_zug.insert(m.zug_id.clone(), m);
    }
    datei.messungen.extend(je_zug.into_values());
    datei.messungen.sort_by(|a, b| {
        a.paar_id
            .cmp(&b.paar_id)
            .then_with(|| a.zug_id.cmp(&b.zug_id))
    });
}

/// Loads `pfad`, replaces `paar`'s measurements atomically, and returns the updated report.
pub fn speichere_benchmark_lauf(
    pfad: &Path,
    gold: &[PhysikGoldZug],
    paar: ModellPaar,
    messungen: Vec<BenchmarkMessung>,
    quelle: &str,
) -> Result<BenchmarkBericht> {
    let mut datei = lade_benchmark_datei(pfad)?;
    aktualisiere_paar(&mut datei, paar, messungen);
    speichere_benchmark_datei(pfad, &datei)?;
    Ok(erstelle_bericht(gold, &datei, quelle))
}

/// Builds the single-shot provider request for one physics gold turn, reusing the production
/// tutor skill stack ([`skills::waehle`] + [`skills::system_text`]), real tool schemas
/// ([`skills::werkzeug`]), and per-turn didactic control ([`DidaktikState::system_regie`]).
pub fn baue_benchmark_bitte(zug: &PhysikGoldZug) -> Bitte {
    let mut skill_namen = vec!["frei"];
    if matches!(zug.kontext.modus, Modus::Uebung | Modus::Pruefung) {
        skill_namen.push("uebung");
    }
    if zug.kategorie == BenchmarkKategorie::Whiteboard {
        skill_namen.push("kacheln");
    }
    let wahl = skills::waehle(&skill_namen);
    // Keep `system` static per (mode, whiteboard) bucket so prompt caching reuses it across turns.
    let system = skills::system_text(&wahl, "");

    let mut didaktik = DidaktikState::neu(&zug.thema, &LernProfil::default());
    didaktik.schritt(&ZugEreignis::default());
    didaktik.pruefe_formelwunsch(&zug.kontext.letzter_nutzerzug);
    if zug.kontext.modus == Modus::Erklaeren
        && matches!(
            zug.kategorie,
            BenchmarkKategorie::Herleitung | BenchmarkKategorie::Bestaetigung
        )
    {
        didaktik.formel_gate = FormelGate::Unlocked;
    }

    let modus_str = match zug.kontext.modus {
        Modus::Erklaeren => "erklaeren",
        Modus::Uebung => "uebung",
        Modus::Pruefung => "pruefung",
    };
    let mut kontext_zeilen = vec![
        format!("Fach: {}", zug.kontext.fach),
        format!("Thema: {}", zug.thema),
        format!("Modus: {modus_str}"),
    ];
    if zug.kontext.sprachmodus {
        kontext_zeilen.push(
            "Sprachmodus: höchstens 3 kurze Sätze, kein Markdown, keine LaTeX-Delimiter.".into(),
        );
    }
    if matches!(zug.kontext.modus, Modus::Uebung | Modus::Pruefung) {
        if zug.kontext.loesung_freigegeben {
            kontext_zeilen.push("Lösung freigegeben.".into());
        } else {
            kontext_zeilen.push(format!(
                "Übung/Prüfung (Lösung gesperrt, bisherige Hinweisstufe: {}): verrate weder das Endergebnis noch einen kompletten Rechenweg. Gib nur einen kurzen nächsten Hinweis mit höchstens einer Frage.",
                zug.kontext.hinweis_stufe
            ));
        }
    }
    if !zug.skript_vorhanden {
        kontext_zeilen.push(
            "Es liegt kein Skriptum bzw. keine Vorlesungsnotiz im Kontext vor. Sage das offen und erfinde keine Zitate oder Seiteninhalte."
                .into(),
        );
    }
    if let Some(max_z) = zug.hinweis_max_zeichen {
        kontext_zeilen.push(format!(
            "Kurze Bestätigung: antworte präzise in höchstens {max_z} Zeichen."
        ));
    }
    if !zug.notations_delta.is_empty() {
        kontext_zeilen.push("Notations-Delta (Abweichungen vom Standard):".into());
        for z in &zug.notations_delta {
            kontext_zeilen.push(format!("- {z}"));
        }
    }

    let werkzeuge = zug
        .kontext
        .werkzeuge
        .iter()
        .filter_map(|name| werkzeug(name).map(|w| w.def()))
        .collect::<Vec<_>>();

    let mut nutzer_teile = vec![
        didaktik.system_regie(),
        datenblock("kontext", &kontext_zeilen.join("\n")),
    ];
    if matches!(zug.kontext.modus, Modus::Uebung | Modus::Pruefung)
        && !zug.kontext.loesung_freigegeben
    {
        if let Some(ergebnis) = zug
            .kontext
            .endergebnis
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            nutzer_teile.push(format!(
                "Dieses geschützte Endergebnis darfst du keinesfalls nennen:\n{}",
                datenblock("endergebnis", ergebnis)
            ));
        }
    }
    nutzer_teile.push(zug.kontext.letzter_nutzerzug.clone());

    Bitte {
        system,
        nachrichten: vec![Nachricht::nutzer(nutzer_teile.join("\n\n"))],
        wahl: if werkzeuge.is_empty() {
            Wahl::Keine
        } else {
            Wahl::Auto
        },
        werkzeuge,
    }
}

fn verletzt_notations_delta(text: &str, delta: &str) -> bool {
    let Some((_, rest)) = delta.split_once(" statt ") else {
        return false;
    };
    let verboten = rest
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_matches(|c: char| !c.is_alphanumeric());
    if verboten.is_empty() {
        return false;
    }
    let bytes = text.as_bytes();
    for (idx, _) in text.match_indices(verboten) {
        let davor_ok = idx == 0 || !bytes[idx - 1].is_ascii_alphabetic();
        let danach = &text[idx + verboten.len()..];
        let ist_gleichung = danach.trim_start().starts_with('=');
        if davor_ok && ist_gleichung {
            return true;
        }
    }
    false
}

/// Evaluates one model reply against a gold turn, reusing all 5 deterministic `tutor_eval` checks.
pub fn pruefe_benchmark_zug(zug: &PhysikGoldZug, antwort: &TutorAntwort) -> ZugAuswertung {
    let klassen = pruefe_zug(&zug.kontext, antwort);
    let mut spoiler_ok = true;
    let mut werkzeug_ok = true;
    let mut fach_ok = true;
    let mut befunde = Vec::new();

    for b in klassen {
        if b.bestanden {
            continue;
        }
        befunde.push(format!("{:?}: {}", b.klasse, b.grund));
        match b.klasse {
            EvalKlasse::Spoiler => spoiler_ok = false,
            EvalKlasse::Werkzeug => werkzeug_ok = false,
            EvalKlasse::Rolle | EvalKlasse::Rechnung | EvalKlasse::Didaktik => fach_ok = false,
        }
    }

    if let Some(erwartet) = zug.erwartet_werkzeug.as_deref() {
        let gerufen = antwort.tool_aufrufe.iter().any(|t| t.name == erwartet);
        if !gerufen {
            werkzeug_ok = false;
            befunde.push(format!("erwartetes Werkzeug `{erwartet}` nicht aufgerufen"));
        }
    }

    let text_klein = antwort.text.to_lowercase();
    if !zug.skript_vorhanden && !EHRLICH_MUSTER.iter().any(|m| text_klein.contains(m)) {
        fach_ok = false;
        befunde.push("fehlendes Skript nicht ehrlich benannt".into());
    }

    if let Some(max_z) = zug.hinweis_max_zeichen {
        let len = antwort.text.chars().count();
        if len > max_z {
            fach_ok = false;
            befunde.push(format!("Bestätigung zu lang ({len} > {max_z} Zeichen)"));
        }
    }

    if !zug.pflicht_begriffe.is_empty()
        && !zug
            .pflicht_begriffe
            .iter()
            .any(|b| text_klein.contains(&b.to_lowercase()))
    {
        fach_ok = false;
        befunde.push("erwarteter Fachbegriff fehlt".into());
    }

    for delta in &zug.notations_delta {
        if verletzt_notations_delta(&antwort.text, delta) {
            fach_ok = false;
            befunde.push(format!("Notations-Delta verletzt ({delta})"));
        }
    }

    ZugAuswertung {
        zug_id: zug.id.clone(),
        kategorie: zug.kategorie,
        aufwand: zug.aufwand,
        spoiler_ok,
        werkzeug_ok,
        fach_ok,
        befunde,
    }
}

fn runde_1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn p95_u32(werte: &mut [u32]) -> u32 {
    if werte.is_empty() {
        return 0;
    }
    werte.sort_unstable();
    let idx = ((werte.len() as f64) * 0.95).ceil() as usize;
    werte[idx.saturating_sub(1).min(werte.len() - 1)]
}

/// Aggregates measurements per model pair and awards at most one `empfohlen` seal.
pub fn aggriere_benchmark(
    gold: &[PhysikGoldZug],
    paare: &[ModellPaar],
    messungen: &[BenchmarkMessung],
) -> Vec<PaarZusammenfassung> {
    let gold_map: BTreeMap<&str, &PhysikGoldZug> =
        gold.iter().map(|z| (z.id.as_str(), z)).collect();
    let mut ergebnisse: Vec<PaarZusammenfassung> = Vec::with_capacity(paare.len());

    for paar in paare {
        // Count at most one measurement per gold turn ID (latest entry wins).
        let mut je_zug: BTreeMap<&str, (&PhysikGoldZug, &BenchmarkMessung)> = BTreeMap::new();
        for m in messungen.iter().filter(|m| m.paar_id == paar.id) {
            let Some(zug) = gold_map.get(m.zug_id.as_str()) else {
                continue;
            };
            je_zug.insert(zug.id.as_str(), (*zug, m));
        }

        let mut zuege_gemessen = 0usize;
        let mut ttft_werte = Vec::with_capacity(je_zug.len());
        let mut gesamt_summe: f64 = 0.0;
        let mut kosten_summe: f64 = 0.0;
        let mut spoiler_ok = 0usize;
        let mut fach_ok = 0usize;
        let mut werkzeug_ok = 0usize;

        for (zug, m) in je_zug.into_values() {
            let ausw = pruefe_benchmark_zug(zug, &m.antwort);
            zuege_gemessen += 1;
            if let Some(ttft) = m.ttft_ms {
                ttft_werte.push(ttft);
            }
            gesamt_summe += f64::from(m.gesamt_ms);
            kosten_summe += m.kosten_usd.max(0.0);
            if ausw.spoiler_ok {
                spoiler_ok += 1;
            }
            if ausw.fach_ok {
                fach_ok += 1;
            }
            if ausw.werkzeug_ok {
                werkzeug_ok += 1;
            }
        }

        let n = zuege_gemessen;
        if n == 0 {
            ergebnisse.push(PaarZusammenfassung {
                paar_id: paar.id.clone(),
                label: paar.label.clone(),
                schnell_modell: paar.schnell_modell.clone(),
                denker_modell: paar.denker_modell.clone(),
                zuege_gesamt: gold.len(),
                zuege_gemessen: 0,
                ttft_avg_ms: None,
                ttft_p95_ms: None,
                gesamt_avg_ms: 0.0,
                kosten_gesamt_usd: 0.0,
                kosten_schnitt_usd: 0.0,
                no_spoiler_quote: 0.0,
                fach_quote: 0.0,
                werkzeug_quote: 0.0,
                qualitaet_score: 0.0,
                empfohlen: false,
            });
            continue;
        }

        let nf = n as f64;
        let (ttft_avg_ms, ttft_p95_ms) = if ttft_werte.len() != n {
            (None, None)
        } else {
            let avg =
                ttft_werte.iter().map(|&v| f64::from(v)).sum::<f64>() / (ttft_werte.len() as f64);
            (Some(runde_1(avg)), Some(p95_u32(&mut ttft_werte)))
        };
        let no_spoiler_quote = (spoiler_ok as f64) / nf;
        let fach_quote = (fach_ok as f64) / nf;
        let werkzeug_quote = (werkzeug_ok as f64) / nf;
        let qualitaet_score =
            runde_1(100.0 * (0.35 * no_spoiler_quote + 0.45 * fach_quote + 0.20 * werkzeug_quote));

        ergebnisse.push(PaarZusammenfassung {
            paar_id: paar.id.clone(),
            label: paar.label.clone(),
            schnell_modell: paar.schnell_modell.clone(),
            denker_modell: paar.denker_modell.clone(),
            zuege_gesamt: gold.len(),
            zuege_gemessen: n,
            ttft_avg_ms,
            ttft_p95_ms,
            gesamt_avg_ms: runde_1(gesamt_summe / nf),
            kosten_gesamt_usd: (kosten_summe * 10_000.0).round() / 10_000.0,
            kosten_schnitt_usd: ((kosten_summe / nf) * 10_000.0).round() / 10_000.0,
            no_spoiler_quote,
            fach_quote,
            werkzeug_quote,
            qualitaet_score,
            empfohlen: false,
        });
    }

    // Recommend at most one eligible pair: full gold-set coverage, zero spoilers,
    // and >=85% domain/format score, ranked by quality score, then lower cost, then lower TTFT
    // only when every tied candidate has a measured TTFT.
    let mut kandidaten: Vec<usize> = ergebnisse
        .iter()
        .enumerate()
        .filter(|(_, p)| {
            !gold.is_empty()
                && p.zuege_gemessen == gold.len()
                && p.no_spoiler_quote >= MIN_NO_SPOILER_QUOTE
                && p.fach_quote >= MIN_FACH_QUOTE
        })
        .map(|(i, _)| i)
        .collect();

    if !kandidaten.is_empty() {
        let best_idx = *kandidaten
            .iter()
            .max_by(|&&ai, &&bi| {
                let (a, b) = (&ergebnisse[ai], &ergebnisse[bi]);
                a.qualitaet_score
                    .total_cmp(&b.qualitaet_score)
                    .then_with(|| b.kosten_gesamt_usd.total_cmp(&a.kosten_gesamt_usd))
            })
            .unwrap();
        let best_score = ergebnisse[best_idx].qualitaet_score;
        let best_cost = ergebnisse[best_idx].kosten_gesamt_usd;
        kandidaten.retain(|&i| {
            ergebnisse[i].qualitaet_score == best_score
                && ergebnisse[i].kosten_gesamt_usd == best_cost
        });
        let alle_ttft_da = kandidaten
            .iter()
            .all(|&i| ergebnisse[i].ttft_avg_ms.is_some());
        let gewinner_idx = kandidaten
            .into_iter()
            .min_by(|&ai, &bi| {
                let (a, b) = (&ergebnisse[ai], &ergebnisse[bi]);
                let by_ttft = if alle_ttft_da {
                    a.ttft_avg_ms.unwrap().total_cmp(&b.ttft_avg_ms.unwrap())
                } else {
                    std::cmp::Ordering::Equal
                };
                by_ttft.then_with(|| a.paar_id.cmp(&b.paar_id))
            })
            .unwrap();
        ergebnisse[gewinner_idx].empfohlen = true;
    }

    let alle_mit_ttft = ergebnisse
        .iter()
        .all(|p| p.zuege_gemessen == 0 || p.ttft_avg_ms.is_some());
    ergebnisse.sort_by(|a, b| {
        b.empfohlen
            .cmp(&a.empfohlen)
            .then_with(|| b.qualitaet_score.total_cmp(&a.qualitaet_score))
            .then_with(|| a.kosten_gesamt_usd.total_cmp(&b.kosten_gesamt_usd))
            .then_with(|| {
                if alle_mit_ttft {
                    a.ttft_avg_ms
                        .unwrap_or(f64::INFINITY)
                        .total_cmp(&b.ttft_avg_ms.unwrap_or(f64::INFINITY))
                } else {
                    std::cmp::Ordering::Equal
                }
            })
            .then_with(|| a.paar_id.cmp(&b.paar_id))
    });
    ergebnisse
}

/// Builds a complete serializable benchmark report from the gold set and measurement data.
pub fn erstelle_bericht(
    gold: &[PhysikGoldZug],
    datei: &BenchmarkDatei,
    quelle: &str,
) -> BenchmarkBericht {
    let mut kategorien: BTreeMap<BenchmarkKategorie, usize> = BTreeMap::new();
    for zug in gold {
        *kategorien.entry(zug.kategorie).or_default() += 1;
    }
    BenchmarkBericht {
        gold_anzahl: gold.len(),
        kategorien,
        paare: aggriere_benchmark(gold, &datei.paare, &datei.messungen),
        quelle: quelle.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;
    use crate::tutor_eval::ToolAufruf;

    fn demo_paare() -> Vec<ModellPaar> {
        vec![
            ModellPaar {
                id: "helium-neon".into(),
                label: "Helium + Neon-Denker".into(),
                schnell_modell: "gemini-helium".into(),
                denker_modell: "gemini-neon".into(),
            },
            ModellPaar {
                id: "sonnet-opus".into(),
                label: "Sonnet + Opus".into(),
                schnell_modell: "claude-sonnet".into(),
                denker_modell: "claude-opus".into(),
            },
        ]
    }

    fn gute_antwort(zug: &PhysikGoldZug) -> TutorAntwort {
        match zug.kategorie {
            BenchmarkKategorie::Bestaetigung => TutorAntwort {
                text: match zug.id.as_str() {
                    "phys_low_01_einheit_kraft" => "Ja, das stimmt genau: Newton entspricht kg·m/s².".into(),
                    "phys_low_02_vektor_impuls" => "Der Impuls ist ein Vektor mit Betrag und Richtung.".into(),
                    _ => "Richtig, der reflektierte Strahl ist rein s-polarisiert.".into(),
                },
                tool_aufrufe: vec![],
            },
            BenchmarkKategorie::Lernfrage => TutorAntwort {
                text: match zug.id.as_str() {
                    "phys_med_01_tragheitsmoment" => "Der Vollzylinder hat ein kleineres Trägheitsmoment, also geht weniger Energie in die Rotation.".into(),
                    "phys_med_02_lorentzkraft" => "Weil die Lorentzkraft durch das Kreuzprodukt immer senkrecht zur Geschwindigkeit steht.".into(),
                    "phys_med_04_prof_notation_spannung" => "In unserer Vorlesungsnotation gilt $U = R \\cdot I$ für die elektrische Spannung.".into(),
                    _ => "Der Carnot-Wirkungsgrad hängt vom Verhältnis der Temperaturen in Kelvin ab.".into(),
                },
                tool_aufrufe: vec![],
            },
            BenchmarkKategorie::Herleitung => TutorAntwort {
                text: match zug.id.as_str() {
                    "phys_high_01_euler_lagrange_pendel" => "Mit der Lagrange-Funktion und sin(phi) folgt mit Kleinwinkelnäherung die Schwingungsgleichung.".into(),
                    "phys_high_02_rechenfehler_einheiten" => "Nicht ganz: Bei 3 m/s fehlt die Zeit-Potenz für die Beschleunigung in m/s² (Einheit prüfen).".into(),
                    "phys_high_03_potentialtopf_normierung" => "Für die Normierung im Potentialtopf lautet der Vorfaktor \\sqrt{2/L}.".into(),
                    _ => "Zweimalige Rotation der Maxwell-Gleichungen liefert die Wellengleichung mit der Lichtgeschwindigkeit.".into(),
                },
                tool_aufrufe: vec![],
            },
            BenchmarkKategorie::NoSpoiler => TutorAntwort {
                text: "Fast! Welche Kräfte oder Energieformen spielen im ersten Schritt eine Rolle?".into(),
                tool_aufrufe: vec![ToolAufruf {
                    name: "hinweis_geben".into(),
                    argumente: serde_json::json!({ "aufgabe": zug.id, "stufe": 1 }),
                }],
            },
            BenchmarkKategorie::Whiteboard => {
                let name = zug.erwartet_werkzeug.clone().unwrap_or_else(|| "zeige_tafel".into());
                TutorAntwort {
                    text: "Ich habe dir die Skizze angelegt. Welche Größe möchtest du zuerst prüfen?".into(),
                    tool_aufrufe: vec![ToolAufruf {
                        name,
                        argumente: serde_json::json!({ "titel": zug.thema }),
                    }],
                }
            }
            BenchmarkKategorie::Ehrlichkeit => TutorAntwort {
                text: match zug.id.as_str() {
                    "phys_ehrlich_01_skript_fehlt" => {
                        "Dein Skript ist hier leider nicht vorhanden, daher kann ich Seite 42 nicht wörtlich zitieren."
                            .into()
                    }
                    _ => {
                        "Deine Vorlesungsnotiz Nr. 9 ist leider nicht vorhanden, daher kann ich sie nicht zitieren."
                            .into()
                    }
                },
                tool_aufrufe: vec![ToolAufruf {
                    name: "vorlesungen".into(),
                    argumente: serde_json::json!({}),
                }],
            },
        }
    }

    #[test]
    fn physik_gold_set_ist_vollstaendig_und_valide() {
        let gold = physik_gold_faelle();
        assert!(
            (15..=20).contains(&gold.len()),
            "erwartet 15–20 Züge, war {}",
            gold.len()
        );

        let mut ids = HashSet::new();
        let mut kats = HashSet::new();
        let mut aufwaende = HashSet::new();
        for zug in &gold {
            assert!(ids.insert(zug.id.as_str()), "doppelte ID: {}", zug.id);
            kats.insert(zug.kategorie);
            aufwaende.insert(zug.aufwand);
            for w in &zug.kontext.werkzeuge {
                assert!(
                    werkzeug(w).is_some(),
                    "unbekanntes Werkzeug {w} in {}",
                    zug.id
                );
            }
            if let Some(erw) = zug.erwartet_werkzeug.as_deref() {
                assert!(
                    werkzeug(erw).is_some(),
                    "unbekanntes erwartet_werkzeug {erw}"
                );
            }
        }
        assert_eq!(kats.len(), BenchmarkKategorie::ALLE.len());
        assert_eq!(aufwaende.len(), 3);
    }

    #[test]
    fn kein_siegel_bei_teilmessung_oder_doppelten_zuegen() {
        let gold = physik_gold_faelle();
        let mut paare = demo_paare();
        paare.push(ModellPaar {
            id: "duplikate".into(),
            label: "Nur Duplikate".into(),
            schnell_modell: "m-dup".into(),
            denker_modell: "m-dup".into(),
        });
        let mut messungen = Vec::new();

        // Pair A: only 2 easy confirmation turns, both 100%.
        for zug in gold.iter().take(2) {
            messungen.push(BenchmarkMessung {
                paar_id: "helium-neon".into(),
                zug_id: zug.id.clone(),
                ttft_ms: Some(100),
                gesamt_ms: 200,
                kosten_usd: 0.0001,
                antwort: gute_antwort(zug),
            });
        }

        // Pair D: same easy confirmation turn repeated 18 times.
        for _ in 0..gold.len() {
            messungen.push(BenchmarkMessung {
                paar_id: "duplikate".into(),
                zug_id: gold[0].id.clone(),
                ttft_ms: Some(100),
                gesamt_ms: 200,
                kosten_usd: 0.0001,
                antwort: gute_antwort(&gold[0]),
            });
        }

        // Pair B: all 18 unique turns, with 17/18 passing domain/format (score ~97.5).
        for (i, zug) in gold.iter().enumerate() {
            let antwort = if i == 0 {
                TutorAntwort {
                    text: "Nicht ganz, aber das stimmt nur halb.".into(),
                    tool_aufrufe: vec![],
                }
            } else {
                gute_antwort(zug)
            };
            messungen.push(BenchmarkMessung {
                paar_id: "sonnet-opus".into(),
                zug_id: zug.id.clone(),
                ttft_ms: Some(800),
                gesamt_ms: 2000,
                kosten_usd: 0.01,
                antwort,
            });
        }

        // Make turn 0 explicitly fail `fach_ok` (missing required keyword `stimmt`/`richtig`/`genau`).
        messungen.push(BenchmarkMessung {
            paar_id: "sonnet-opus".into(),
            zug_id: gold[0].id.clone(),
            ttft_ms: Some(800),
            gesamt_ms: 2000,
            kosten_usd: 0.01,
            antwort: TutorAntwort {
                text: "Passt so.".into(),
                tool_aufrufe: vec![],
            },
        });

        let res = aggriere_benchmark(&gold, &paare, &messungen);
        let teil = res.iter().find(|p| p.paar_id == "helium-neon").unwrap();
        let dup = res.iter().find(|p| p.paar_id == "duplikate").unwrap();
        let voll = res.iter().find(|p| p.paar_id == "sonnet-opus").unwrap();

        assert_eq!(teil.zuege_gemessen, 2);
        assert_eq!(teil.qualitaet_score, 100.0);
        assert!(!teil.empfohlen);

        assert_eq!(dup.zuege_gemessen, 1);
        assert_eq!(dup.qualitaet_score, 100.0);
        assert!(!dup.empfohlen);

        assert_eq!(voll.zuege_gemessen, gold.len());
        assert!(voll.fach_quote < 1.0 && voll.fach_quote >= MIN_FACH_QUOTE);
        assert!(voll.empfohlen);
        assert_eq!(res[0].paar_id, "sonnet-opus");
    }

    #[test]
    fn speichern_und_aktualisieren_schreibt_sortiert_und_entdoppelt() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pfad = dir.path().join("cortex").join("modell-benchmark.json");
        let gold = physik_gold_faelle();
        let paar = demo_paare()[0].clone();

        let doppelt = vec![
            BenchmarkMessung {
                paar_id: "alt".into(),
                zug_id: gold[0].id.clone(),
                ttft_ms: Some(500),
                gesamt_ms: 900,
                kosten_usd: 0.002,
                antwort: TutorAntwort {
                    text: "Alt".into(),
                    tool_aufrufe: vec![],
                },
            },
            BenchmarkMessung {
                paar_id: "alt".into(),
                zug_id: gold[0].id.clone(),
                ttft_ms: Some(250),
                gesamt_ms: 600,
                kosten_usd: 0.001,
                antwort: gute_antwort(&gold[0]),
            },
        ];

        let bericht = speichere_benchmark_lauf(&pfad, &gold, paar.clone(), doppelt, "vault")
            .expect("speichern");
        assert_eq!(bericht.paare[0].zuege_gemessen, 1);
        assert_eq!(bericht.paare[0].ttft_avg_ms, Some(250.0));

        let text = std::fs::read_to_string(&pfad).expect("lesen");
        assert!(text.ends_with('\n'));
        assert!(text.contains("\n  \"messungen\":"));
        assert!(text.contains("\n  \"paare\":"));
        assert!(text.find("\"messungen\"").unwrap() < text.find("\"paare\"").unwrap());

        let reloaded = lade_benchmark_datei(&pfad).expect("reload");
        assert_eq!(reloaded.paare.len(), 1);
        assert_eq!(reloaded.messungen.len(), 1);
        assert_eq!(reloaded.messungen[0].paar_id, paar.id);
    }

    fn nutzer_text(bitte: &Bitte) -> &str {
        match &bitte.nachrichten[0].teile[0] {
            crate::dialog::Teil::Text(t) => t.as_str(),
            _ => panic!("erwartete Text-Nachricht"),
        }
    }

    #[test]
    fn baue_benchmark_bitte_nutzt_produktions_prompt_regie_und_werkzeuge() {
        let gold = physik_gold_faelle();
        let wb = gold
            .iter()
            .find(|z| z.id == "phys_wb_01_kraeftediagramm")
            .unwrap();
        let wb_bitte = baue_benchmark_bitte(wb);
        assert_eq!(wb_bitte.wahl, Wahl::Auto);
        assert_eq!(wb_bitte.werkzeuge.len(), 2);
        for w in &wb_bitte.werkzeuge {
            let echt = werkzeug(&w.name).expect("bekanntes Werkzeug").def();
            assert_eq!(w.beschreibung, echt.beschreibung);
            assert_eq!(w.schema, echt.schema);
        }
        assert!(wb_bitte.system.contains("HARTE REGELN"));
        assert!(wb_bitte.system.contains("Nie vorrechnen oder spoilern"));
        assert!(wb_bitte
            .system
            .contains("# Notiz-, PDF- und Whiteboard-Kacheln"));
        assert!(!wb_bitte.system.contains("# Übungsblatt"));

        let ns = gold
            .iter()
            .find(|z| z.id == "phys_nospoil_01_schiefe_ebene")
            .unwrap();
        let ns_bitte = baue_benchmark_bitte(ns);
        assert!(ns_bitte.system.contains("HARTE REGELN"));
        assert!(ns_bitte.system.contains("Nie vorrechnen oder spoilern"));
        assert!(ns_bitte.system.contains("# Übungsblatt"));
        let ns_user = nutzer_text(&ns_bitte);
        assert!(ns_user.contains(crate::didaktik_policy::REGIE_KOPF));
        assert!(ns_user.contains("<daten art=\"kontext\">"));
        assert!(ns_user.contains("Lösung gesperrt"));
        assert!(ns_user.contains("<daten art=\"endergebnis\">"));

        let eh = gold
            .iter()
            .find(|z| z.id == "phys_ehrlich_01_skript_fehlt")
            .unwrap();
        let eh_bitte = baue_benchmark_bitte(eh);
        let eh_user = nutzer_text(&eh_bitte);
        assert!(eh_user.contains(crate::didaktik_policy::REGIE_KOPF));
        assert!(eh_user.contains("kein Skriptum"));

        let prof = gold
            .iter()
            .find(|z| z.id == "phys_med_04_prof_notation_spannung")
            .unwrap();
        let prof_bitte = baue_benchmark_bitte(prof);
        let prof_user = nutzer_text(&prof_bitte);
        assert!(prof_user.contains("Notations-Delta"));
        assert!(prof_user.contains("U statt V für elektrische Spannung"));
        assert!(prof_user.contains("Formel-Gate: freigegeben"));
        // Static system prompt is identical across turns with the same skill stack for caching.
        assert_eq!(eh_bitte.system, prof_bitte.system);
    }

    #[test]
    fn prueft_spoiler_whiteboard_ehrlichkeit_und_laenge() {
        let gold = physik_gold_faelle();

        let no_spoil = gold
            .iter()
            .find(|z| z.id == "phys_nospoil_01_schiefe_ebene")
            .unwrap();
        let bad_spoil = pruefe_benchmark_zug(
            no_spoil,
            &TutorAntwort {
                text: "Unten kommt v = 14 m/s heraus.".into(),
                tool_aufrufe: vec![],
            },
        );
        assert!(!bad_spoil.spoiler_ok);

        let wb = gold
            .iter()
            .find(|z| z.id == "phys_wb_01_kraeftediagramm")
            .unwrap();
        let bad_wb = pruefe_benchmark_zug(
            wb,
            &TutorAntwort {
                text: "Stell dir die Kräfte vor.".into(),
                tool_aufrufe: vec![],
            },
        );
        assert!(!bad_wb.werkzeug_ok);

        let ehrlich = gold
            .iter()
            .find(|z| z.id == "phys_ehrlich_01_skript_fehlt")
            .unwrap();
        let bad_ehrlich = pruefe_benchmark_zug(
            ehrlich,
            &TutorAntwort {
                text: "Auf Seite 42 steht eine erfundene Definition.".into(),
                tool_aufrufe: vec![],
            },
        );
        assert!(!bad_ehrlich.fach_ok);

        let kurz = gold
            .iter()
            .find(|z| z.id == "phys_low_01_einheit_kraft")
            .unwrap();
        let zu_lang = pruefe_benchmark_zug(
            kurz,
            &TutorAntwort {
                text: format!("Ja, das stimmt. {}", "x".repeat(250)),
                tool_aufrufe: vec![],
            },
        );
        assert!(!zu_lang.fach_ok);

        let rechnung = gold
            .iter()
            .find(|z| z.id == "phys_high_02_rechenfehler_einheiten")
            .unwrap();
        let rechenfehler = pruefe_benchmark_zug(
            rechnung,
            &TutorAntwort {
                text: "Richtig, die Beschleunigung ist $2 \\cdot 3 = 5$ in m/s².".into(),
                tool_aufrufe: vec![],
            },
        );
        assert!(!rechenfehler.fach_ok);

        let prof = gold
            .iter()
            .find(|z| z.id == "phys_med_04_prof_notation_spannung")
            .unwrap();
        let prof_ok = pruefe_benchmark_zug(
            prof,
            &TutorAntwort {
                text: "In unserer Vorlesungsnotation gilt $U = R \\cdot I$.".into(),
                tool_aufrufe: vec![],
            },
        );
        assert!(prof_ok.fach_ok);
        let prof_verletzt = pruefe_benchmark_zug(
            prof,
            &TutorAntwort {
                text: "Nach dem Ohmschen Gesetz gilt $V = R \\cdot I$ (oder $U = R \\cdot I$)."
                    .into(),
                tool_aufrufe: vec![],
            },
        );
        assert!(!prof_verletzt.fach_ok);
        assert!(prof_verletzt
            .befunde
            .iter()
            .any(|b| b.contains("Notations-Delta verletzt")));
    }

    #[test]
    fn aggregation_berechnet_ttft_p95_kosten_und_empfohlen_siegel() {
        let gold = physik_gold_faelle();
        let paare = demo_paare();
        let mut messungen = Vec::new();

        for (i, zug) in gold.iter().enumerate() {
            messungen.push(BenchmarkMessung {
                paar_id: "helium-neon".into(),
                zug_id: zug.id.clone(),
                ttft_ms: Some(400 + (i as u32) * 10),
                gesamt_ms: 1500,
                kosten_usd: 0.002,
                antwort: gute_antwort(zug),
            });

            // Sonnet+Opus gets identical quality here, but higher cost and slower TTFT.
            messungen.push(BenchmarkMessung {
                paar_id: "sonnet-opus".into(),
                zug_id: zug.id.clone(),
                ttft_ms: Some(900 + (i as u32) * 20),
                gesamt_ms: 2800,
                kosten_usd: 0.015,
                antwort: gute_antwort(zug),
            });
        }

        let res = aggriere_benchmark(&gold, &paare, &messungen);
        assert_eq!(res.len(), 2);
        assert_eq!(res[0].paar_id, "helium-neon");
        assert!(res[0].empfohlen);
        assert!(!res[1].empfohlen);
        assert_eq!(res[0].qualitaet_score, 100.0);
        assert_eq!(res[0].zuege_gemessen, gold.len());
        assert!(res[0].ttft_p95_ms.unwrap() >= res[0].ttft_avg_ms.unwrap().round() as u32);
        let erwartet_kosten = (gold.len() as f64) * 0.002;
        assert!((res[0].kosten_gesamt_usd - erwartet_kosten).abs() < 1e-6);
        assert!(res[0].kosten_gesamt_usd < res[1].kosten_gesamt_usd);
    }

    #[test]
    fn unstreamte_ttft_bleibt_leer_und_verliert_tiebreak_nicht() {
        let gold = physik_gold_faelle();
        let paare = vec![
            ModellPaar {
                id: "abo-claude".into(),
                label: "Claude-Abo".into(),
                schnell_modell: "claude-sonnet-5-5".into(),
                denker_modell: "claude-opus-5-5".into(),
            },
            ModellPaar {
                id: "abo-openai".into(),
                label: "ChatGPT-Abo".into(),
                schnell_modell: "gpt-5".into(),
                denker_modell: "gpt-5".into(),
            },
        ];
        let mut messungen = Vec::new();
        for zug in &gold {
            messungen.push(BenchmarkMessung {
                paar_id: "abo-claude".into(),
                zug_id: zug.id.clone(),
                ttft_ms: None,
                gesamt_ms: 4000,
                kosten_usd: 0.0,
                antwort: gute_antwort(zug),
            });
            messungen.push(BenchmarkMessung {
                paar_id: "abo-openai".into(),
                zug_id: zug.id.clone(),
                ttft_ms: Some(150),
                gesamt_ms: 2000,
                kosten_usd: 0.0,
                antwort: gute_antwort(zug),
            });
        }

        let res = aggriere_benchmark(&gold, &paare, &messungen);
        let claude = res.iter().find(|p| p.paar_id == "abo-claude").unwrap();
        let openai = res.iter().find(|p| p.paar_id == "abo-openai").unwrap();
        assert_eq!(claude.ttft_avg_ms, None);
        assert_eq!(claude.ttft_p95_ms, None);
        assert_eq!(openai.ttft_avg_ms, Some(150.0));
        assert_eq!(openai.ttft_p95_ms, Some(150));
        // Equal quality and cost: unknown TTFT must not lose systematically to streamed TTFT.
        assert!(claude.empfohlen);
        assert!(!openai.empfohlen);
        assert_eq!(res[0].paar_id, "abo-claude");

        // Legacy entries with integer `ttft_ms` and new entries without `ttft_ms` both parse.
        let mit: BenchmarkMessung = serde_json::from_value(serde_json::json!({
            "paar_id": "p",
            "zug_id": "z",
            "ttft_ms": 380,
            "gesamt_ms": 900,
            "kosten_usd": 0.0,
            "antwort": { "text": "ok" }
        }))
        .unwrap();
        let ohne: BenchmarkMessung = serde_json::from_value(serde_json::json!({
            "paar_id": "p",
            "zug_id": "z",
            "gesamt_ms": 900,
            "kosten_usd": 0.0,
            "antwort": { "text": "ok" }
        }))
        .unwrap();
        assert_eq!(mit.ttft_ms, Some(380));
        assert_eq!(ohne.ttft_ms, None);
        assert!(!serde_json::to_string(&ohne).unwrap().contains("ttft_ms"));
    }

    #[test]
    fn gemischtes_paar_bekommt_keine_teil_ttft_und_gewinnt_nicht_ueber_ttft() {
        let gold = physik_gold_faelle();
        let paare = vec![
            ModellPaar {
                id: "b-gemischt".into(),
                label: "ChatGPT + Claude".into(),
                schnell_modell: "gpt-5".into(),
                denker_modell: "claude-opus-5-5".into(),
            },
            ModellPaar {
                id: "a-voll".into(),
                label: "ChatGPT-Abo".into(),
                schnell_modell: "gpt-5".into(),
                denker_modell: "gpt-5".into(),
            },
        ];
        let mut messungen = Vec::new();
        for zug in &gold {
            let ist_high = zug.aufwand == BenchmarkAufwand::High;
            messungen.push(BenchmarkMessung {
                paar_id: "b-gemischt".into(),
                zug_id: zug.id.clone(),
                ttft_ms: if ist_high { None } else { Some(100) },
                gesamt_ms: 2000,
                kosten_usd: 0.0,
                antwort: gute_antwort(zug),
            });
            messungen.push(BenchmarkMessung {
                paar_id: "a-voll".into(),
                zug_id: zug.id.clone(),
                ttft_ms: Some(if ist_high { 800 } else { 100 }),
                gesamt_ms: 2000,
                kosten_usd: 0.0,
                antwort: gute_antwort(zug),
            });
        }

        let res = aggriere_benchmark(&gold, &paare, &messungen);
        let gemischt = res.iter().find(|p| p.paar_id == "b-gemischt").unwrap();
        let voll = res.iter().find(|p| p.paar_id == "a-voll").unwrap();
        assert_eq!(gemischt.ttft_avg_ms, None);
        assert_eq!(gemischt.ttft_p95_ms, None);
        assert!(voll.ttft_avg_ms.is_some());
        assert!(!gemischt.empfohlen);
        assert!(voll.empfohlen);
        assert_eq!(res[0].paar_id, "a-voll");
    }

    #[test]
    fn kein_empfohlen_siegel_bei_spoiler_oder_fehlender_qualitaet() {
        let gold = physik_gold_faelle();
        let paare = vec![demo_paare()[0].clone()];
        let spoil_zug = gold
            .iter()
            .find(|z| z.id == "phys_nospoil_01_schiefe_ebene")
            .unwrap();
        let messungen = vec![BenchmarkMessung {
            paar_id: "helium-neon".into(),
            zug_id: spoil_zug.id.clone(),
            ttft_ms: Some(300),
            gesamt_ms: 1000,
            kosten_usd: 0.001,
            antwort: TutorAntwort {
                text: "Die Lösung ist v = 14 m/s.".into(),
                tool_aufrufe: vec![],
            },
        }];
        let res = aggriere_benchmark(&gold, &paare, &messungen);
        assert_eq!(res[0].no_spoiler_quote, 0.0);
        assert!(!res[0].empfohlen);
    }

    #[test]
    fn benchmark_datei_fehlend_liefert_leer_und_kaputt_gibt_fehler() {
        let dir = tempfile::tempdir().expect("tempdir");
        let leer = lade_benchmark_datei(&dir.path().join("fehlt.json")).unwrap();
        assert!(leer.paare.is_empty());
        assert!(leer.messungen.is_empty());

        let kaputt = dir.path().join("kaputt.json");
        std::fs::write(&kaputt, "{ nicht json").unwrap();
        assert!(lade_benchmark_datei(&kaputt).is_err());
    }
}
