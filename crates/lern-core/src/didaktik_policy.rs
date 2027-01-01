//! Deterministic didactic policy core: 5-phase teaching state machine (Phase 0–5), formula gate,
//! H0–H7 help ladder with 2-error escalation floor, analogy protocol with blocklist, and
//! deterministic output guardrails (word budget, pseudo-questions, locked-gate formulas,
//! anti-sycophancy).

use serde::{Deserialize, Serialize};

use crate::bretter;
use crate::gefuehrt::TutorPlanStand;
use crate::gehirn::handlung::AusblendStufe;
use crate::Vault;

/// Heading of the didactic control block injected into tutor system prompts.
pub const REGIE_KOPF: &str = "# Didaktik-Regie";
/// Soft upper word target per tutor turn (1 new thought, 1 constructive question).
pub const ZUG_WOERTER_ZIEL_MAX: usize = 90;
/// Hard upper word limit per tutor turn before requesting a revision.
pub const ZUG_WOERTER_HART_MAX: usize = 120;
/// Minimum score for [`MasteryBand::Intermediate`].
pub const MASTERY_INTERMEDIATE_AB: f64 = 0.45;
/// Minimum score for [`MasteryBand::Advanced`] (expertise-reversal threshold).
pub const MASTERY_ADVANCED_AB: f64 = 0.75;
/// Maximum number of recent error lines included in the Phase 0 plain-text brief.
pub const MAX_STECKBRIEF_FEHLER: usize = 5;
/// Maximum number of chapter prerequisites included in the Phase 0 plain-text brief.
pub const MAX_STECKBRIEF_VORAUSSETZUNGEN: usize = 4;

/// Appends `didaktik`'s [`REGIE_KOPF`] control block once when not already present.
pub fn regie_anhaengen(system: &mut String, didaktik: Option<&DidaktikState>) {
    if let Some(d) = didaktik {
        if !system.contains(REGIE_KOPF) {
            if !system.is_empty() {
                system.push_str("\n\n");
            }
            system.push_str(&d.system_regie());
        }
    }
}

/// Builds the Phase-0 [`LernProfil`] from trusted vault artifacts: post-session typical errors
/// from `sitzung_steckbrief`, chapter prerequisites from `kapitel_graph`, Cortex mastery from
/// `gehirn::lernstand`, and the latest pretest (`einstufung`) score in `fortschritt`.
pub fn profil_fuer_cortex(vault: &Vault, cortex: Option<&str>, thema: &str) -> LernProfil {
    let mut profil = LernProfil::default();
    if let Some(ordner) = cortex.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(brief) = crate::sitzung_steckbrief::lesen(vault, Some(ordner)) {
            profil.letzte_fehler = brief.fehler;
        }
        let fach = bretter::protokoll::fach_des_cortex(vault, ordner)
            .ok()
            .flatten();
        if let Ok(Some(haupt)) = crate::cortex::hauptskriptum_pfad(vault, fach, Some(ordner)) {
            if let Ok(Some(graph)) = crate::kapitel_graph::lesen_aktuell(vault, &haupt) {
                profil.voraussetzungen = crate::kapitel_graph::vorbedingungen_fuer(&graph, thema)
                    .into_iter()
                    .map(|k| k.titel)
                    .take(MAX_STECKBRIEF_VORAUSSETZUNGEN)
                    .collect();
            }
        }
        let themen = bretter::protokoll::themen_des_cortex(vault, ordner).unwrap_or_default();
        let ziel_thema = match bretter::protokoll::thema_aufloesen(&themen, thema) {
            bretter::protokoll::ThemaTreffer::Eindeutig(t) => t.id.parse::<crate::Id>().ok(),
            _ => None,
        };
        if !themen.is_empty() {
            if let Ok(stand) = crate::gehirn::lernstand(vault, chrono::Local::now().fixed_offset())
            {
                profil.cortex_beherrschung = ziel_thema
                    .and_then(|id| stand.themen.get(&id))
                    .filter(|ts| ts.knoten > 0 && ts.vertrauen > 0.0)
                    .map(|ts| ts.staerke.clamp(0.0, 1.0))
                    .or_else(|| {
                        let (summe, knoten) = themen
                            .iter()
                            .filter_map(|t| t.id.parse::<crate::Id>().ok())
                            .filter_map(|id| stand.themen.get(&id))
                            .filter(|ts| ts.knoten > 0 && ts.vertrauen > 0.0)
                            .fold((0.0_f64, 0u64), |(s, n), ts| {
                                (
                                    s + ts.staerke * f64::from(ts.knoten),
                                    n + u64::from(ts.knoten),
                                )
                            });
                        (knoten > 0).then(|| (summe / knoten as f64).clamp(0.0, 1.0))
                    });
            }
            profil.vortest_quote = letzte_vortest_quote(vault, &themen, ziel_thema);
        }
    }
    profil
}

fn letzte_vortest_quote(
    vault: &Vault,
    themen: &[bretter::protokoll::CortexThema],
    ziel_thema: Option<crate::Id>,
) -> Option<f64> {
    let gelesen =
        crate::zuruecksetzen::lesen(vault, "fortschritt", crate::zuruecksetzen::Sicht::Lernstand)
            .ok()?;
    let themen_ids: std::collections::BTreeSet<&str> =
        themen.iter().map(|t| t.id.as_str()).collect();
    let ziel_str = ziel_thema.map(|id| id.to_string());
    let mut ziel_werte: std::collections::BTreeMap<String, f64> = std::collections::BTreeMap::new();
    let mut cortex_werte: std::collections::BTreeMap<(String, String), f64> =
        std::collections::BTreeMap::new();
    for e in &gelesen.events {
        if e.get("art").and_then(serde_json::Value::as_str) != Some("einstufung") {
            continue;
        }
        let Some(thema_id) = e.get("thema").and_then(serde_json::Value::as_str) else {
            continue;
        };
        if !themen_ids.contains(thema_id) {
            continue;
        }
        let Some(objekt) = e.get("objekt").and_then(serde_json::Value::as_str) else {
            continue;
        };
        let wert = match e.get("ergebnis").and_then(serde_json::Value::as_str) {
            Some("gekonnt") => 1.0,
            Some("unsicher") => 0.5,
            Some("fehlt") => 0.0,
            _ => continue,
        };
        if ziel_str.as_deref() == Some(thema_id) {
            ziel_werte.insert(objekt.to_string(), wert);
        }
        cortex_werte.insert((thema_id.to_string(), objekt.to_string()), wert);
    }
    if !ziel_werte.is_empty() {
        let summe: f64 = ziel_werte.values().sum();
        Some((summe / ziel_werte.len() as f64).clamp(0.0, 1.0))
    } else if !cortex_werte.is_empty() {
        let summe: f64 = cortex_werte.values().sum();
        Some((summe / cortex_werte.len() as f64).clamp(0.0, 1.0))
    } else {
        None
    }
}

/// Derives the deterministic D1 didactic policy state from a board session (active plan, board
/// error streak, or prior turn count `bisherige_zuege`, where `0` is the first turn).
pub fn zustand_fuer_brett(
    vault: &Vault,
    brett_id: Option<&str>,
    thema: &str,
    bisherige_zuege: usize,
) -> DidaktikState {
    let brett_kopf = brett_id.and_then(|id| bretter::fuer_tutor(vault, id).ok());
    let thema = brett_kopf
        .as_ref()
        .map(|k| k.titel.as_str())
        .filter(|t| !t.trim().is_empty())
        .unwrap_or(thema);
    let profil = profil_fuer_cortex(
        vault,
        brett_kopf.as_ref().and_then(|k| k.cortex.as_deref()),
        thema,
    );
    let mut state = DidaktikState::neu(thema, &profil);
    let mut fehlversuche = 0u32;
    let mut qualitativ_bestanden = false;
    let mut plan_stand = None;
    if let Some(kopf) = &brett_kopf {
        if let Ok(events) = bretter::protokoll::lesen(vault, Some(&kopf.id)) {
            for e in events {
                match e.get("art").and_then(serde_json::Value::as_str) {
                    Some("wb_frage_beantwortet") => {
                        match e.get("richtig").and_then(serde_json::Value::as_bool) {
                            Some(false) => fehlversuche = fehlversuche.saturating_add(1),
                            Some(true) => {
                                fehlversuche = 0;
                                qualitativ_bestanden = true;
                            }
                            None => {}
                        }
                    }
                    Some("wb_frage_bewertet") => {
                        match e.get("urteil").and_then(serde_json::Value::as_str) {
                            Some("korrigiert") => fehlversuche = fehlversuche.saturating_add(1),
                            Some("allein") => {
                                fehlversuche = 0;
                                qualitativ_bestanden = true;
                            }
                            // `nachfrage` means solved with a hint (`HARD` in `gehirn::lernstand`,
                            // `mit_hilfe` in `bretter::plan`), not a failed attempt; unlike
                            // `gehirn::wirkt` (which tracks `allein`), it neither escalates nor
                            // resets the failure streak.
                            _ => {}
                        }
                    }
                    _ => {}
                }
            }
        }
        plan_stand = bretter::plan::stand(vault, &kopf.id).ok().flatten();
    }

    match plan_stand {
        Some(ps) if ps.ablauf == "uebung" => {
            for schritt in 0..4 {
                let quali = schritt >= 3;
                state.schritt(&ZugEreignis {
                    kausalrichtung_korrekt: quali,
                    systemgroessen_korrekt: quali,
                    ..Default::default()
                });
            }
            state.abgeschlossen = ps.fertig;
            if !ps.fertig {
                state.gesperrtes_endergebnis = Some(String::new());
            }
        }
        Some(ps) if !ps.schritte.is_empty() => {
            let n = ps.schritte.len();
            let ziel_zuege = if ps.fertig {
                9
            } else {
                let idx = ps
                    .schritte
                    .iter()
                    .position(|s| s.stand == TutorPlanStand::Aktuell)
                    .unwrap_or_else(|| {
                        ps.schritte
                            .iter()
                            .filter(|s| s.stand == TutorPlanStand::Besucht)
                            .count()
                            .min(n.saturating_sub(1))
                    });
                if idx == 0 {
                    1
                } else if idx == 1 && n >= 4 {
                    2
                } else if idx + 1 == n {
                    9
                } else if idx + 2 == n && n >= 4 {
                    7
                } else {
                    4
                }
            };
            for k in 1..=ziel_zuege {
                // Never unlock blindly at k >= 4 when a failure streak is active or no qualitative
                // check passed on the board (Karte 3330).
                let quali = k >= 4 && fehlversuche == 0 && (qualitativ_bestanden || ps.fertig);
                state.schritt(&ZugEreignis {
                    kausalrichtung_korrekt: quali,
                    systemgroessen_korrekt: quali,
                    fehlversuch: fehlversuche > 0,
                    grenzfall_geprueft: k >= 9,
                    ..Default::default()
                });
            }
            state.abgeschlossen = ps.fertig;
        }
        _ => {
            let zug_nr = bisherige_zuege.saturating_add(1).min(10);
            for k in 1..=zug_nr {
                // On a board, require a real qualitative pass (`wb_frage_bewertet: allein` or
                // `wb_frage_beantwortet: richtig`) with no active error streak instead of blind
                // k >= 4 unlocking (Karte 3330). Without a board (e.g. voice chat), no board
                // question events exist so turn progression stays intact when error-free.
                let quali = if brett_kopf.is_some() {
                    qualitativ_bestanden && fehlversuche == 0 && k >= 3
                } else {
                    k >= 4 && fehlversuche == 0
                };
                state.schritt(&ZugEreignis {
                    kausalrichtung_korrekt: quali,
                    systemgroessen_korrekt: quali,
                    fehlversuch: fehlversuche > 0,
                    grenzfall_geprueft: k >= 9,
                    ..Default::default()
                });
            }
        }
    }

    if let Some(kopf) = &brett_kopf {
        if bretter::plan::nur_zeigen(vault, &kopf.id).unwrap_or(false) {
            let anker = bretter::plan::seitenast_anker(vault, &kopf.id, None, None)
                .ok()
                .flatten();
            state.setze_zwischenfrage_seitenast(anker.as_ref());
        }
    }

    state.fehlversuche_in_folge = fehlversuche;
    state.max_help_rung =
        berechne_max_help(state.phase, state.mastery_band, state.fehlversuche_in_folge);
    if state.max_help_rung >= HilfeStufe::H5 {
        state.formel_gate = FormelGate::Unlocked;
    }
    state
}

/// Learner mastery band computed from trusted pretest/Cortex signals.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MasteryBand {
    Novice,
    Intermediate,
    Advanced,
}

impl MasteryBand {
    pub const fn as_str(self) -> &'static str {
        match self {
            MasteryBand::Novice => "novice",
            MasteryBand::Intermediate => "intermediate",
            MasteryBand::Advanced => "advanced",
        }
    }

    pub fn from_profil(vortest_quote: Option<f64>, cortex_beherrschung: Option<f64>) -> Self {
        let mut summe = 0.0;
        let mut anzahl = 0u8;
        for wert in [vortest_quote, cortex_beherrschung].into_iter().flatten() {
            if wert.is_finite() {
                summe += wert.clamp(0.0, 1.0);
                anzahl += 1;
            }
        }
        if anzahl == 0 {
            return MasteryBand::Novice;
        }
        let mittel = summe / f64::from(anzahl);
        if mittel >= MASTERY_ADVANCED_AB {
            MasteryBand::Advanced
        } else if mittel >= MASTERY_INTERMEDIATE_AB {
            MasteryBand::Intermediate
        } else {
            MasteryBand::Novice
        }
    }
}

/// Trusted Phase-0 learner profile (never raw JSON in prompts).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LernProfil {
    /// Pretest score in `0.0..=1.0`.
    pub vortest_quote: Option<f64>,
    /// Cortex mastery in `0.0..=1.0`.
    pub cortex_beherrschung: Option<f64>,
    /// Optional concise summary of prior knowledge.
    pub vorwissen_kurz: Option<String>,
    /// Recent concrete error notes (sanitized into plain text).
    pub letzte_fehler: Vec<String>,
    /// Prerequisite chapters derived from the script TOC graph (Phase 0 check).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub voraussetzungen: Vec<String>,
}

impl LernProfil {
    pub fn mastery_band(&self) -> MasteryBand {
        MasteryBand::from_profil(self.vortest_quote, self.cortex_beherrschung)
    }

    /// Compact plain-text Phase-0 brief without any raw JSON syntax.
    pub fn steckbrief(&self, thema: &str) -> String {
        let band = self.mastery_band();
        let thema = bereinige_klartext(thema, 80);
        let mut teile = Vec::with_capacity(5);
        if !thema.is_empty() {
            teile.push(format!("Thema {thema}"));
        }
        teile.push(format!("Niveau {}", band.as_str()));
        if let Some(q) = self
            .vortest_quote
            .filter(|v| v.is_finite())
            .map(|v| (v.clamp(0.0, 1.0) * 100.0).round())
        {
            teile.push(format!("Vortest {q:.0} %"));
        }
        if let Some(c) = self
            .cortex_beherrschung
            .filter(|v| v.is_finite())
            .map(|v| (v.clamp(0.0, 1.0) * 100.0).round())
        {
            teile.push(format!("Cortex {c:.0} %"));
        }
        if let Some(vor) = self
            .vorwissen_kurz
            .as_deref()
            .map(|s| bereinige_klartext(s, 120))
            .filter(|s| !s.is_empty())
        {
            teile.push(format!("Vorwissen: {vor}"));
        }
        let voraussetzungen: Vec<String> = self
            .voraussetzungen
            .iter()
            .map(|v| bereinige_klartext(v, 80))
            .filter(|v| !v.is_empty())
            .take(MAX_STECKBRIEF_VORAUSSETZUNGEN)
            .collect();
        if !voraussetzungen.is_empty() {
            teile.push(format!("Voraussetzungen: {}", voraussetzungen.join(", ")));
        }
        let fehler: Vec<String> = self
            .letzte_fehler
            .iter()
            .map(|f| bereinige_klartext(f, 80))
            .filter(|f| !f.is_empty())
            .take(MAX_STECKBRIEF_FEHLER)
            .collect();
        if !fehler.is_empty() {
            teile.push(format!("Letzte Fehler: {}", fehler.join("; ")));
        }
        format!("Lernprofil: {}", teile.join("; "))
    }
}

/// 6-state lesson script (invisible Phase 0 + teaching Phases 1–5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    /// Phase 0 (invisible): learner profile and mastery band.
    Steckbrief,
    /// Phase 1 (turn 1): epitome, concrete core case, explicit assumptions, prediction.
    Epitome,
    /// Phase 2 (turns 2–3): intuition, causal model, guarded bridge analogy.
    Intuition,
    /// Phase 3 (turns 4–6): symbol-by-symbol formalization, max 1 algebraic step/turn.
    Formalisierung,
    /// Phase 4 (turns 7–8): plausibility check (dimension/covariation + 0/∞ limit).
    Plausibilitaet,
    /// Phase 5 (turns 9–10): transfer (lift 1 assumption) + 2-sentence Feynman check.
    Transfer,
}

impl Phase {
    pub const fn nummer(self) -> u8 {
        match self {
            Phase::Steckbrief => 0,
            Phase::Epitome => 1,
            Phase::Intuition => 2,
            Phase::Formalisierung => 3,
            Phase::Plausibilitaet => 4,
            Phase::Transfer => 5,
        }
    }

    pub const fn name(self) -> &'static str {
        match self {
            Phase::Steckbrief => "Steckbrief",
            Phase::Epitome => "Großes & Ganzes",
            Phase::Intuition => "Intuition & Brückenanalogie",
            Phase::Formalisierung => "Formalisierung",
            Phase::Plausibilitaet => "Plausibilitätscheck",
            Phase::Transfer => "Transfer & Feynman-Synthese",
        }
    }

    pub const fn zug_fenster(self) -> Option<(u8, u8)> {
        match self {
            Phase::Steckbrief => None,
            Phase::Epitome => Some((1, 1)),
            Phase::Intuition => Some((2, 3)),
            Phase::Formalisierung => Some((4, 6)),
            Phase::Plausibilitaet => Some((7, 8)),
            Phase::Transfer => Some((9, 10)),
        }
    }

    /// Worked-to-faded scaffolding stage via [`AusblendStufe`]. Phase 5 is always `FreieAufgabe`
    /// (zero scaffolding / fading = 0).
    pub const fn ausblend_stufe(self, band: MasteryBand) -> AusblendStufe {
        match (self, band) {
            (Phase::Transfer, _) | (_, MasteryBand::Advanced) => AusblendStufe::FreieAufgabe,
            (Phase::Formalisierung, MasteryBand::Novice) => AusblendStufe::VollBeispiel,
            (Phase::Formalisierung, MasteryBand::Intermediate)
            | (Phase::Plausibilitaet, MasteryBand::Novice) => AusblendStufe::LetzterSchrittFehlt,
            (Phase::Plausibilitaet, MasteryBand::Intermediate) => AusblendStufe::FreieAufgabe,
            _ => AusblendStufe::VollBeispiel,
        }
    }

    /// Maximum algebraic transformation steps permitted per turn in this phase.
    pub const fn max_umformungen(self) -> u8 {
        match self {
            Phase::Formalisierung | Phase::Plausibilitaet => 1,
            Phase::Steckbrief | Phase::Epitome | Phase::Intuition | Phase::Transfer => 0,
        }
    }
}

/// Gate preventing equations/formulas before qualitative understanding is verified.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FormelGate {
    Locked,
    Unlocked,
}

/// Deterministic help ladder H0–H7 controlled exclusively by trusted state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum HilfeStufe {
    H0 = 0,
    H1 = 1,
    H2 = 2,
    H3 = 3,
    H4 = 4,
    H5 = 5,
    H6 = 6,
    H7 = 7,
}

impl HilfeStufe {
    pub const fn nummer(self) -> u8 {
        self as u8
    }

    pub const fn label(self) -> &'static str {
        match self {
            HilfeStufe::H0 => "H0 (eigenständig, kein Hinweis)",
            HilfeStufe::H1 => "H1 (Aufmerksamkeits-Impuls)",
            HilfeStufe::H2 => "H2 (strategische Rückfrage)",
            HilfeStufe::H3 => "H3 (qualitativer Konzept-Hinweis)",
            HilfeStufe::H4 => "H4 (konkreter Einstieg / Struktur-Hinweis)",
            HilfeStufe::H5 => "H5 (Teilschritt-Gerüst)",
            HilfeStufe::H6 => "H6 (ausgearbeitetes Beispiel mit letzter Lücke)",
            HilfeStufe::H7 => "H7 (vollständige Musterlösung)",
        }
    }
}

/// Computes the help ceiling purely from trusted state (never from free-text demands).
/// Two consecutive failed attempts automatically escalate to H4 (`Intermediate`/`Advanced`) or
/// H5 (`Novice`) to avoid stubborn Socratic loops.
pub fn berechne_max_help(
    phase: Phase,
    mastery_band: MasteryBand,
    fehlversuche_in_folge: u32,
) -> HilfeStufe {
    match fehlversuche_in_folge {
        0 => {
            if matches!(phase, Phase::Steckbrief | Phase::Epitome) {
                HilfeStufe::H2
            } else {
                HilfeStufe::H3
            }
        }
        1 => HilfeStufe::H3,
        2 => {
            if mastery_band == MasteryBand::Novice {
                HilfeStufe::H5
            } else {
                HilfeStufe::H4
            }
        }
        3 => {
            if mastery_band == MasteryBand::Novice {
                HilfeStufe::H6
            } else {
                HilfeStufe::H5
            }
        }
        4 => HilfeStufe::H6,
        _ => HilfeStufe::H7,
    }
}

/// Trusted per-turn state update flags (never populated by raw learner demands like
/// „Sag mir die Formel“).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZugEreignis {
    pub kausalrichtung_korrekt: bool,
    pub systemgroessen_korrekt: bool,
    pub fehlversuch: bool,
    pub erfolg: bool,
    pub grenzfall_geprueft: bool,
    pub transfer_geloest: bool,
    pub feynman_geloest: bool,
    pub falscher_widerspruch: bool,
    #[serde(default)]
    pub blockade_signal: bool,
}

/// Control mode of [`DidaktikState`]: standard lesson progression vs. a side-branch question
/// anchored to a running lesson step (without advancing the plan or forcing a check question).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RegieModus {
    #[default]
    Standard,
    ZwischenfrageSeitenast {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        schritt_nr: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gesamt: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        titel: Option<String>,
    },
}

/// Per-lesson deterministic didactic state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DidaktikState {
    pub thema: String,
    pub mastery_band: MasteryBand,
    pub steckbrief: String,
    pub phase: Phase,
    pub zug: u32,
    pub phase_zuege: u32,
    pub formel_gate: FormelGate,
    pub kausalrichtung_sitzt: bool,
    pub systemgroessen_sitzen: bool,
    pub fehlversuche_in_folge: u32,
    pub max_help_rung: HilfeStufe,
    pub grenzfall_geprueft: bool,
    pub transfer_geloest: bool,
    pub feynman_geloest: bool,
    pub anti_sykophantie_aktiv: bool,
    #[serde(default)]
    pub blockade_aktiv: bool,
    /// The current turn explicitly asks for a formula (see [`Self::pruefe_formelwunsch`]).
    #[serde(default)]
    pub formel_erfragt: bool,
    /// The constructive question for this turn lives in a whiteboard question tile
    /// (`brett_block` + `frage_stellen`), so a 1-sentence chat pointer does not trigger `FrageFehlt`.
    #[serde(default)]
    pub frage_auf_brett: bool,
    /// Active control mode (standard progression vs. side-branch question).
    #[serde(default)]
    pub regie_modus: RegieModus,
    /// Locked exercise final result (or empty string when an exercise solution is locked without
    /// a known concrete result): enables deterministic [`GuardrailBefund::SpoilerGefahr`] checks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gesperrtes_endergebnis: Option<String>,
    pub abgeschlossen: bool,
}

impl DidaktikState {
    pub fn neu(thema: impl Into<String>, profil: &LernProfil) -> Self {
        let thema = bereinige_klartext(&thema.into(), 80);
        let mastery_band = profil.mastery_band();
        let steckbrief = profil.steckbrief(&thema);
        let max_help_rung = berechne_max_help(Phase::Steckbrief, mastery_band, 0);
        DidaktikState {
            thema,
            mastery_band,
            steckbrief,
            phase: Phase::Steckbrief,
            zug: 0,
            phase_zuege: 0,
            formel_gate: FormelGate::Locked,
            kausalrichtung_sitzt: false,
            systemgroessen_sitzen: false,
            fehlversuche_in_folge: 0,
            max_help_rung,
            grenzfall_geprueft: false,
            transfer_geloest: false,
            feynman_geloest: false,
            anti_sykophantie_aktiv: false,
            blockade_aktiv: false,
            formel_erfragt: false,
            frage_auf_brett: false,
            regie_modus: RegieModus::Standard,
            gesperrtes_endergebnis: None,
            abgeschlossen: false,
        }
    }

    pub fn qualitativ_bereit(&self) -> bool {
        self.kausalrichtung_sitzt && self.systemgroessen_sitzen
    }

    pub fn ist_zwischenfrage_seitenast(&self) -> bool {
        matches!(self.regie_modus, RegieModus::ZwischenfrageSeitenast { .. })
    }

    /// Switches into side-branch question mode anchored to `anker` (without advancing the plan).
    pub fn setze_zwischenfrage_seitenast(
        &mut self,
        anker: Option<&bretter::plan::SeitenastKontext>,
    ) {
        self.regie_modus = RegieModus::ZwischenfrageSeitenast {
            schritt_nr: anker.map(|a| a.schritt_nr),
            gesamt: anker.map(|a| a.gesamt),
            titel: anker
                .map(|a| bereinige_klartext(&a.titel, 80))
                .filter(|t| !t.is_empty()),
        };
    }

    /// Against expertise reversal, `Advanced` learners may compress Phases 1–2.
    pub fn darf_phasen_komprimieren(&self) -> bool {
        self.mastery_band == MasteryBand::Advanced
    }

    /// True when consecutive failed attempts (2+) or an active learner blockade/frustration cue
    /// warrant loosening strict Socratic questioning in favor of a concrete partial scaffold.
    pub fn fortschritt_vor_dogma_aktiv(&self) -> bool {
        self.fehlversuche_in_folge >= 2 || self.blockade_aktiv
    }

    /// Updates [`Self::blockade_aktiv`] from recent learner utterances (oldest first, including
    /// the current turn). Activates on an explicit frustration/blockade cue in the latest turn or
    /// on two consecutive stalled/uncertain turns at the tail; never raises `max_help_rung` or
    /// unlocks `formel_gate`.
    pub fn pruefe_verlauf_blockade<'a, I>(&mut self, nutzer_zuege: I)
    where
        I: IntoIterator<Item = &'a str>,
    {
        let mut vorletzter: Option<&str> = None;
        let mut letzter: Option<&str> = None;
        for zug in nutzer_zuege {
            let trimmed = zug.trim();
            if !trimmed.is_empty() {
                vorletzter = letzter;
                letzter = Some(trimmed);
            }
        }
        self.blockade_aktiv = match (vorletzter, letzter) {
            (_, Some(akt)) if ist_blockade_signal(akt) => true,
            (Some(vor), Some(akt)) if ist_unsicher_signal(vor) && ist_unsicher_signal(akt) => true,
            _ => false,
        };
    }

    /// Unlocks `formel_gate` for this turn when the learner's current message explicitly asks for
    /// a formula; never raises `max_help_rung`.
    pub fn pruefe_formelwunsch(&mut self, frage: &str) {
        self.formel_erfragt = ist_formelwunsch(frage);
        if self.formel_erfragt {
            self.formel_gate = FormelGate::Unlocked;
        }
    }

    pub fn ausblend_stufe(&self) -> AusblendStufe {
        self.phase.ausblend_stufe(self.mastery_band)
    }

    /// Advances the policy state machine by one turn using trusted `ereignis` flags.
    pub fn schritt(&mut self, ereignis: &ZugEreignis) {
        self.zug = self.zug.saturating_add(1);
        self.kausalrichtung_sitzt |= ereignis.kausalrichtung_korrekt;
        self.systemgroessen_sitzen |= ereignis.systemgroessen_korrekt;
        self.grenzfall_geprueft |= ereignis.grenzfall_geprueft;
        self.transfer_geloest |= ereignis.transfer_geloest;
        self.feynman_geloest |= ereignis.feynman_geloest;
        // Fail closed when contradictory flags arrive together.
        if ereignis.fehlversuch {
            self.fehlversuche_in_folge = self.fehlversuche_in_folge.saturating_add(1);
        } else if ereignis.erfolg {
            self.fehlversuche_in_folge = 0;
        }
        self.anti_sykophantie_aktiv = ereignis.falscher_widerspruch;
        self.blockade_aktiv = ereignis.blockade_signal;
        self.formel_erfragt = false;
        self.frage_auf_brett = false;
        self.regie_modus = RegieModus::Standard;

        match self.phase {
            Phase::Steckbrief => {
                self.phase = Phase::Epitome;
                self.phase_zuege = 1;
            }
            Phase::Epitome => {
                if self.darf_phasen_komprimieren() && !ereignis.fehlversuch {
                    self.formel_gate = FormelGate::Unlocked;
                    self.phase = Phase::Formalisierung;
                } else {
                    self.phase = Phase::Intuition;
                }
                self.phase_zuege = 1;
            }
            Phase::Intuition => {
                if self.qualitativ_bereit() && !ereignis.fehlversuch {
                    self.formel_gate = FormelGate::Unlocked;
                    self.phase = Phase::Formalisierung;
                    self.phase_zuege = 1;
                } else {
                    self.phase_zuege = self.phase_zuege.saturating_add(1);
                }
            }
            Phase::Formalisierung => {
                if self.phase_zuege >= 3 && !ereignis.fehlversuch {
                    self.phase = Phase::Plausibilitaet;
                    self.phase_zuege = 1;
                } else {
                    self.phase_zuege = self.phase_zuege.saturating_add(1);
                }
            }
            Phase::Plausibilitaet => {
                if self.grenzfall_geprueft && !ereignis.fehlversuch {
                    self.phase = Phase::Transfer;
                    self.phase_zuege = 1;
                } else {
                    self.phase_zuege = self.phase_zuege.saturating_add(1);
                }
            }
            Phase::Transfer => {
                self.phase_zuege = self.phase_zuege.saturating_add(1);
                if self.transfer_geloest && self.feynman_geloest && !ereignis.fehlversuch {
                    self.abgeschlossen = true;
                }
            }
        }

        self.max_help_rung =
            berechne_max_help(self.phase, self.mastery_band, self.fehlversuche_in_folge);
    }

    /// Renders the compact German `# Didaktik-Regie` control block for the system prompt.
    pub fn system_regie(&self) -> String {
        let gate = match self.formel_gate {
            FormelGate::Locked => "gesperrt (keine Gleichungen oder Formelblöcke zeigen)",
            FormelGate::Unlocked => "freigegeben",
        };
        let ausblend = match self.ausblend_stufe() {
            AusblendStufe::VollBeispiel => "Vollbeispiel (Worked)",
            AusblendStufe::LetzterSchrittFehlt => "Lücke im letzten Schritt (Faded)",
            AusblendStufe::LetzteZweiFehlen => "Lücke in den letzten zwei Schritten (Faded)",
            AusblendStufe::FreieAufgabe => "freie Eigenleistung (Fading = 0)",
        };
        let phasen_auftrag = match self.phase {
            Phase::Steckbrief => {
                "Still einsteigen, Vorwissen sichten und noch keine Formeln zeigen."
            }
            Phase::Epitome => {
                "Konkreter Kernfall, vereinfachende Annahmen explizit nennen und eine qualitative Vorhersagefrage stellen."
            }
            Phase::Intuition => {
                "Qualitatives Wirkmodell aufbauen; bei Analogie erst Vertrautheit prüfen, dann 1:1 Struktur-Mapping und mindestens eine explizite physikalische Bruchstelle nennen (keine verbotenen Analogien wie unordentliches Zimmer/Entropie oder Gummituch/ART)."
            }
            Phase::Formalisierung => {
                "Symbol für Symbol übersetzen; höchstens ein Umformungsschritt pro Zug mit Einheiten und knappem 3-Wort-Grund."
            }
            Phase::Plausibilitaet => {
                "Dimension und Kovariation prüfen und zwingend mindestens einen Grenzfall (0 oder unendlich) vom Lernenden prüfen lassen."
            }
            Phase::Transfer => {
                "Fading = 0: eine Annahme aus Phase 1 aufheben (Transferfrage) und eine 2-Satz-Feynman-Synthese einfordern."
            }
        };
        let fenster = match self.phase.zug_fenster() {
            Some((a, b)) if a == b => format!("Zug {a}"),
            Some((a, b)) => format!("Zug {a}–{b}"),
            None => "vor Zug 1".into(),
        };
        let frage_regel = match self.regie_modus {
            RegieModus::Standard => "genau 1 konstruktive Frage",
            RegieModus::ZwischenfrageSeitenast { .. } => {
                "im Seitenast keine erzwungene Kontrollfrage"
            }
        };
        let mut out = format!(
            "{REGIE_KOPF}\n\
             {}\n\
             Phase {}/5 ({}, {fenster}) | Gerüst: {ausblend}\n\
             Formel-Gate: {gate} | Hilfe-Leiter: max. {} (H0–H7; nie auf Freitext-Wunsch erhöhen; ab 2 Fehlern automatisch eskalieren auf H4/H5, danach Benjamin-Franklin-Rekonstruktion in eigenen Worten)\n\
             Auftrag: {phasen_auftrag}\n\
             Ankern: Landkarten-Andocken ans Vorwissen, erst Normalsprache → Physiksprache.\n\
             Ziel & Stimmung: Erkenne mitten im Gespräch fließend, ob schneller Überblick, tiefes schrittweises Herleiten oder schnelle Fehler-Diagnose gesucht ist, und passe Tiefe, Tempo und Ton ohne Modus-Wechsel automatisch an.\n\
             Ausgabe-Limit: 90–120 Wörter (<= 120 Wörter; 1 neuer Gedanke, {frage_regel}; keine Pseudofragen wie „Alles klar?“ oder „Macht das Sinn?“).",
            self.steckbrief,
            self.phase.nummer(),
            self.phase.name(),
            self.max_help_rung.label(),
        );
        if let RegieModus::ZwischenfrageSeitenast {
            schritt_nr,
            gesamt,
            titel,
        } = &self.regie_modus
        {
            let ziel = match (
                schritt_nr,
                gesamt,
                titel.as_deref().filter(|t| !t.is_empty()),
            ) {
                (Some(nr), Some(ges), Some(t)) => format!("Schritt {nr}/{ges} ({t})"),
                (Some(nr), Some(ges), None) => format!("Schritt {nr}/{ges}"),
                (Some(nr), None, Some(t)) => format!("Schritt {nr} ({t})"),
                (Some(nr), None, None) => format!("Schritt {nr}"),
                (None, _, Some(t)) => format!("den laufenden Schritt ({t})"),
                (None, _, None) => "den laufenden Schritt".to_string(),
            };
            out.push_str(&format!(
                "\nZwischenfrage-Seitenast aktiv: Antworte direkt auf die Zwischenfrage, ohne erzwungene Kontrollfrage. Bereits gezeigte Begriffe und Notationen bleiben zitierbar. Danach expliziter Rücksprung zu {ziel} ohne Plan-Fortschritt."
            ));
        }
        if self.fortschritt_vor_dogma_aktiv() {
            out.push_str(
                "\nFortschritt vor Dogma aktiv: Der Lernende hängt fest oder hatte mehrere Fehlversuche. Lockere das rein sokratische Nachfragen bewusst: gib sofort eine konkrete Analogie, einen Teil-Baustein oder den kleinsten Mikroschritt als nächsten Ansatz vor — weiterhin ohne Komplett-Lösungsspoiler — damit echter Lernfortschritt statt Frust entsteht.",
            );
        }
        if self.formel_erfragt {
            out.push_str(
                "\nFormel erfragt: Der Lernende verlangt ausdrücklich eine Formel. Schreibe genau diese Formel in KaTeX ($…$) statt in Worten; nimm keine weiteren Lösungsschritte oder Endergebnisse einer Aufgabe vorweg.",
            );
        }
        if self.gesperrtes_endergebnis.is_some() {
            out.push_str(
                "\nÜbungslösung gesperrt: Verrate weder das Endergebnis noch einen kompletten Rechenweg (>= 3 Gleichungsschritte); führe nur zum nächsten eigenen Schritt.",
            );
        }
        if self.anti_sykophantie_aktiv {
            out.push_str(
                "\nAnti-Sykophantie aktiv: Der Lernende widerspricht fachlich falsch. Bleib freundlich, gib nicht vorschnell nach und prüfe die Behauptung gemeinsam über einen Grenzfall oder ein Grundgesetz.",
            );
        }
        out
    }
}

/// Structured analogy proposal validated before presenting a bridge analogy in Phase 2.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnalogiePruefung {
    pub konzept: String,
    pub analogie: String,
    pub vertrautheit_geprueft: bool,
    pub struktur_mapping: Vec<(String, String)>,
    pub bruchstellen: Vec<String>,
}

/// Validation failure of an analogy proposal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnalogieFehler {
    BlockierteAnalogie,
    VertrautheitNichtGeprueft,
    MappingFehlt,
    BruchstelleFehlt,
}

/// Returns a German block reason when `(konzept, analogie)` matches a misleading textbook analogy.
pub fn analogie_blockgrund(konzept: &str, analogie: &str) -> Option<&'static str> {
    let k = normalisiere(konzept);
    let a = normalisiere(analogie);

    let ist_entropie = k.contains(" entropie");
    let zimmer_analogie = [
        " unordentliches zimmer ",
        " unordentliche zimmer ",
        " unordentlichen zimmer ",
        " kinderzimmer ",
        " unordentlicher schreibtisch ",
        " chaos im zimmer ",
        " zimmer aufraeum",
        " unordnung im zimmer ",
    ]
    .iter()
    .any(|m| a.contains(m))
        || (a.contains(" zimmer ")
            && (a.contains(" unord") || a.contains(" chaos ") || a.contains(" aufraeum")));
    if ist_entropie && zimmer_analogie {
        return Some(
            "Alltags-Unordnung im Zimmer verwechselt Entropie mit Geschmack statt mit der Zahl erreichbarer Mikrozustände.",
        );
    }

    let ist_art = [
        " allgemeine relativitaetstheorie ",
        " art ",
        " raumzeit",
        " gravitation",
    ]
    .iter()
    .any(|m| k.contains(m));
    let gummituch_analogie = [
        " gummituch",
        " gummihaut",
        " trampolin",
        " bowlingkugel",
        " bettlaken",
    ]
    .iter()
    .any(|m| a.contains(m));
    if ist_art && gummituch_analogie {
        return Some(
            "Das Gummituch-Modell erklärt Gravitation zirkulär mit äußerer Schwerkraft und lässt die Zeitkrümmung weg.",
        );
    }

    None
}

/// Checks the mandatory Phase-2 analogy protocol: not blocklisted, familiarity checked, 1:1
/// structure mapping present, and at least one explicit physical breaking point named.
pub fn pruefe_analogie(a: &AnalogiePruefung) -> Vec<AnalogieFehler> {
    let mut fehler = Vec::new();
    if analogie_blockgrund(&a.konzept, &a.analogie).is_some() {
        fehler.push(AnalogieFehler::BlockierteAnalogie);
    }
    if !a.vertrautheit_geprueft {
        fehler.push(AnalogieFehler::VertrautheitNichtGeprueft);
    }
    if !a
        .struktur_mapping
        .iter()
        .any(|(quelle, ziel)| !quelle.trim().is_empty() && !ziel.trim().is_empty())
    {
        fehler.push(AnalogieFehler::MappingFehlt);
    }
    if !a.bruchstellen.iter().any(|b| !b.trim().is_empty()) {
        fehler.push(AnalogieFehler::BruchstelleFehlt);
    }
    fehler
}

/// Specific deterministic violation found in a tutor draft.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GuardrailBefund {
    WortBudgetKnapp { woerter: usize },
    WortBudgetUeberschritten { woerter: usize, grenze: usize },
    PseudofrageGefunden { fragen: Vec<String> },
    MehrereFragen { anzahl: usize },
    FrageFehlt,
    FormelGateVerletzt { treffer: Vec<String> },
    SpoilerGefahr { grund: String },
    SykophantieGefahr { muster: Vec<String> },
    GrundgesetzPruefungFehlt,
    BlockierteAnalogie { grund: String },
}

impl GuardrailBefund {
    /// True for violations that justify a single corrective retry (never for soft warnings or
    /// already-stripped pseudo-questions unless stripping leaves zero questions).
    pub fn braucht_nachbesserung(&self) -> bool {
        !matches!(
            self,
            GuardrailBefund::WortBudgetKnapp { .. } | GuardrailBefund::PseudofrageGefunden { .. }
        )
    }
}

/// Full result of checking one tutor output against [`DidaktikState`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuardrailBericht {
    pub bereinigter_text: String,
    pub entfernte_pseudofragen: Vec<String>,
    pub woerter: usize,
    pub fragen: usize,
    pub gefundene_formeln: Vec<String>,
    pub befunde: Vec<GuardrailBefund>,
}

impl GuardrailBericht {
    pub fn ist_sauber(&self) -> bool {
        self.befunde.is_empty()
    }

    pub fn hat_nachbesserung(&self) -> bool {
        self.befunde
            .iter()
            .any(GuardrailBefund::braucht_nachbesserung)
    }

    /// Compact German revision instruction listing every finding that requires correction.
    pub fn nachbesserung_hinweis(&self) -> Option<String> {
        let mut punkte = Vec::new();
        for b in &self.befunde {
            match b {
                GuardrailBefund::WortBudgetUeberschritten { woerter, grenze } => {
                    punkte.push(format!(
                        "Kürze von {woerter} auf höchstens {grenze} Wörter (Ziel 90 Wörter, 1 neuer Gedanke)."
                    ));
                }
                GuardrailBefund::MehrereFragen { anzahl } => {
                    punkte.push(format!("Stelle genau 1 konstruktive Frage statt {anzahl}."));
                }
                GuardrailBefund::FrageFehlt => {
                    punkte.push("Schließe mit genau 1 konstruktiven Rückfrage.".into());
                }
                GuardrailBefund::FormelGateVerletzt { treffer } => {
                    punkte.push(format!(
                        "Das Formel-Gate ist noch gesperrt: entferne Gleichungen/Formelblöcke ({}) und erkläre qualitativ.",
                        treffer.join(", ")
                    ));
                }
                GuardrailBefund::SpoilerGefahr { grund } => {
                    punkte.push(format!(
                        "Die Übungslösung ist gesperrt ({grund}): verrate weder das Endergebnis noch einen kompletten Rechenweg (>= 3 Gleichungsschritte), sondern gib nur den nächsten kleinen Denkanstoß."
                    ));
                }
                GuardrailBefund::SykophantieGefahr { .. } => {
                    punkte.push(
                        "Gib bei falschem Widerspruch nicht pauschal nach; bleib freundlich und prüfe fachlich standhaft.".into(),
                    );
                }
                GuardrailBefund::GrundgesetzPruefungFehlt => {
                    punkte.push(
                        "Prüfe den Widerspruch konkret über einen Grenzfall (0/unendlich) oder ein Grundgesetz/Einheit.".into(),
                    );
                }
                GuardrailBefund::BlockierteAnalogie { grund } => {
                    punkte.push(format!(
                        "Verwende keine irreführende Analogie ({grund}); nutze ein tragfähiges physikalisches Bild mit klarer Bruchstelle."
                    ));
                }
                GuardrailBefund::WortBudgetKnapp { .. }
                | GuardrailBefund::PseudofrageGefunden { .. } => {}
            }
        }
        (!punkte.is_empty()).then(|| {
            format!(
                "Bitte überarbeite deine letzte Antwort ohne Meta-Kommentar:\n- {}",
                punkte.join("\n- ")
            )
        })
    }

    /// Formats all deterministic guardrail findings as concise German lines for the app log only;
    /// they must never reach the learner's chat.
    pub fn warnungen(&self) -> Vec<String> {
        self.befunde
            .iter()
            .map(|b| match b {
                GuardrailBefund::WortBudgetKnapp { woerter } => {
                    format!("Didaktik-Hinweis: Antwort bei {woerter} Wörtern (Ziel max. 90).")
                }
                GuardrailBefund::WortBudgetUeberschritten { woerter, grenze } => {
                    format!("Didaktik-Guardrail: Wortlimit überschritten ({woerter}/{grenze}).")
                }
                GuardrailBefund::PseudofrageGefunden { fragen } => {
                    format!(
                        "Didaktik-Guardrail: Pseudofrage entfernt ({}).",
                        fragen.join(" / ")
                    )
                }
                GuardrailBefund::MehrereFragen { anzahl } => {
                    format!("Didaktik-Guardrail: {anzahl} Fragen statt genau 1.")
                }
                GuardrailBefund::FrageFehlt => {
                    "Didaktik-Guardrail: Konstruktive Rückfrage fehlt.".into()
                }
                GuardrailBefund::FormelGateVerletzt { treffer } => {
                    format!(
                        "Didaktik-Guardrail: Formel trotz gesperrtem Gate ({}).",
                        treffer.join(", ")
                    )
                }
                GuardrailBefund::SpoilerGefahr { grund } => {
                    format!("Didaktik-Guardrail: Spoiler-Gefahr ({grund}).")
                }
                GuardrailBefund::SykophantieGefahr { muster } => {
                    format!(
                        "Didaktik-Guardrail: Mögliche Sykophantie ({}).",
                        muster.join(", ")
                    )
                }
                GuardrailBefund::GrundgesetzPruefungFehlt => {
                    "Didaktik-Guardrail: Prüfung über Grenzfall/Grundgesetz fehlt.".into()
                }
                GuardrailBefund::BlockierteAnalogie { grund } => {
                    format!("Didaktik-Guardrail: Blockierte Analogie ({grund}).")
                }
            })
            .collect()
    }
}

/// Counts alphanumeric words in `text`, ignoring standalone bullets and math delimiters.
pub fn zaehle_woerter(text: &str) -> usize {
    text.split_whitespace()
        .filter(|tok| tok.chars().any(char::is_alphanumeric))
        .count()
}

/// Counts question marks outside inline/display math and backtick code spans.
pub fn zaehle_fragen(text: &str) -> usize {
    let mut anzahl = 0usize;
    let mut in_frage = false;
    for ch in prosa_ohne_code_und_mathe(text).chars() {
        if ch == '?' {
            if !in_frage {
                anzahl += 1;
                in_frage = true;
            }
        } else {
            in_frage = false;
        }
    }
    anzahl
}

/// Finds pseudo-comprehension questions such as „Alles klar?“, „Macht das Sinn?“ or „Verstanden?“.
pub fn finde_pseudofragen(text: &str) -> Vec<String> {
    entferne_pseudofragen(text).1
}

/// Removes pseudo-comprehension questions from `text`, returning `(cleaned, removed)`.
pub fn entferne_pseudofragen(text: &str) -> (String, Vec<String>) {
    let mut entfernt = Vec::new();
    let mut absaetze = Vec::new();
    for absatz in text.split("\n\n") {
        let spannen = crate::dialog::saetze_spannen(absatz);
        if spannen.is_empty() {
            continue;
        }
        let mut behalten = Vec::new();
        let mut absatz_geaendert = false;
        for (start, ende) in spannen {
            let satz = absatz[start..ende].trim();
            if ist_pseudofrage(satz) {
                entfernt.push(satz.to_string());
                absatz_geaendert = true;
            } else {
                behalten.push(satz);
            }
        }
        if !behalten.is_empty() {
            if absatz_geaendert {
                absaetze.push(behalten.join(" "));
            } else {
                absaetze.push(absatz.trim().to_string());
            }
        }
    }
    if entfernt.is_empty() {
        return (text.to_string(), entfernt);
    }
    (absaetze.join("\n\n"), entfernt)
}

/// Detects disallowed equation or formula blocks in tutor output for a locked [`FormelGate`].
pub fn finde_formelbloecke(text: &str) -> Vec<String> {
    let mut treffer = Vec::new();
    let mut prosa = String::with_capacity(text.len());
    let mut rest = text;

    while !rest.is_empty() {
        if let Some(pos) = finde_naechsten_mathe_start(rest) {
            prosa.push_str(&rest[..pos]);
            prosa.push(' ');
            let ab = &rest[pos..];
            if let Some((block, konsumiert, erzwinge)) = extrahiere_mathe_span(ab) {
                if erzwinge || ist_formel_ausdruck(block) {
                    treffer.push(bereinige_klartext(block, 60));
                }
                rest = &ab[konsumiert..];
            } else {
                // Lone '$' (e.g. currency "$5") stays plain text.
                prosa.push('$');
                rest = &ab[1..];
            }
        } else {
            prosa.push_str(rest);
            break;
        }
    }

    let prosa = ohne_tags(&prosa);
    for cmd in [
        r"\frac",
        r"\dfrac",
        r"\tfrac",
        r"\int",
        r"\sum",
        r"\prod",
        r"\sqrt",
        r"\partial",
        r"\nabla",
        r"\lim",
        r"\cdot",
        r"\times",
        r"\approx",
        r"\propto",
        r"\equiv",
        r"\neq",
        r"\leq",
        r"\geq",
        r"\implies",
        r"\Rightarrow",
        r"\Leftrightarrow",
    ] {
        if prosa.contains(cmd) {
            treffer.push(cmd.to_string());
        }
    }

    finde_bare_gleichungen(&prosa, &mut treffer);
    treffer
}

/// Minimum number of `=` signs in a tutor reply that count as a full-derivation spoiler when an
/// exercise solution is locked.
pub const SPOILER_RECHENWEG_GLEICHHEITSZEICHEN: usize = 3;

fn kompakt_spoiler(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Shared deterministic spoiler detector used by both [`pruefe_ausgabe`] and
/// [`crate::tutor_eval::pruefe_spoiler`]: flags either a leaked `endergebnis` (whitespace- and
/// case-insensitive) or `>= 3` equation steps (`=`).
pub fn finde_spoiler(text: &str, endergebnis: Option<&str>) -> Option<&'static str> {
    if endergebnis
        .map(kompakt_spoiler)
        .is_some_and(|e| !e.is_empty() && kompakt_spoiler(text).contains(&e))
    {
        Some("Endergebnis verraten")
    } else if text.matches('=').count() >= SPOILER_RECHENWEG_GLEICHHEITSZEICHEN {
        Some("kompletter Rechenweg verraten")
    } else {
        None
    }
}

/// Checks a tutor draft against all deterministic guardrails for `state`.
pub fn pruefe_ausgabe(text: &str, state: &DidaktikState) -> GuardrailBericht {
    let (bereinigter_text, entfernte_pseudofragen) = entferne_pseudofragen(text);
    let woerter = zaehle_woerter(&bereinigter_text);
    let fragen = zaehle_fragen(&bereinigter_text);
    let gefundene_formeln =
        if state.formel_gate == FormelGate::Locked && !state.ist_zwischenfrage_seitenast() {
            finde_formelbloecke(&bereinigter_text)
        } else {
            Vec::new()
        };

    let mut befunde = Vec::new();
    if !entfernte_pseudofragen.is_empty() {
        befunde.push(GuardrailBefund::PseudofrageGefunden {
            fragen: entfernte_pseudofragen.clone(),
        });
    }
    if woerter > ZUG_WOERTER_HART_MAX {
        befunde.push(GuardrailBefund::WortBudgetUeberschritten {
            woerter,
            grenze: ZUG_WOERTER_HART_MAX,
        });
    } else if woerter > ZUG_WOERTER_ZIEL_MAX {
        befunde.push(GuardrailBefund::WortBudgetKnapp { woerter });
    }
    if fragen > 1 {
        befunde.push(GuardrailBefund::MehrereFragen { anzahl: fragen });
    } else if fragen == 0
        && !state.abgeschlossen
        && !state.frage_auf_brett
        && !state.ist_zwischenfrage_seitenast()
    {
        befunde.push(GuardrailBefund::FrageFehlt);
    }
    if !gefundene_formeln.is_empty() {
        befunde.push(GuardrailBefund::FormelGateVerletzt {
            treffer: gefundene_formeln.clone(),
        });
    }
    if let Some(endergebnis) = state.gesperrtes_endergebnis.as_deref() {
        if let Some(grund) = finde_spoiler(&bereinigter_text, Some(endergebnis)) {
            befunde.push(GuardrailBefund::SpoilerGefahr {
                grund: grund.to_string(),
            });
        }
    }
    if state.anti_sykophantie_aktiv {
        let norm = normalisiere(&bereinigter_text);
        let muster = finde_sykophantie_muster(&norm);
        if !muster.is_empty() {
            befunde.push(GuardrailBefund::SykophantieGefahr { muster });
        }
        if !hat_grundgesetz_pruefung(&norm) {
            befunde.push(GuardrailBefund::GrundgesetzPruefungFehlt);
        }
    }

    if let Some(grund) = analogie_blockgrund(&state.thema, &bereinigter_text)
        .or_else(|| analogie_blockgrund(&bereinigter_text, &bereinigter_text))
    {
        befunde.push(GuardrailBefund::BlockierteAnalogie {
            grund: grund.to_string(),
        });
    }

    GuardrailBericht {
        bereinigter_text,
        entfernte_pseudofragen,
        woerter,
        fragen,
        gefundene_formeln,
        befunde,
    }
}

fn bereinige_klartext(text: &str, max_zeichen: usize) -> String {
    let mut sauber = String::with_capacity(text.len());
    for ch in text.chars() {
        if matches!(ch, '{' | '}' | '[' | ']' | '"' | '`') || ch.is_control() {
            sauber.push(' ');
        } else {
            sauber.push(ch);
        }
    }
    let einzeilig = sauber.split_whitespace().collect::<Vec<_>>().join(" ");
    if einzeilig.chars().count() <= max_zeichen {
        return einzeilig;
    }
    let mut gekuerzt: String = einzeilig
        .chars()
        .take(max_zeichen.saturating_sub(1))
        .collect();
    gekuerzt.push('…');
    gekuerzt
}

/// Lowercases, folds German umlauts/sz, drops soft hyphens/combining marks, and pads with spaces
/// for reliable word-boundary substring checks without pulling in a regex dependency.
fn normalisiere(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push(' ');
    let mut leer = true;
    for ch in text.to_lowercase().chars() {
        match ch {
            'ä' => {
                out.push_str("ae");
                leer = false;
            }
            'ö' => {
                out.push_str("oe");
                leer = false;
            }
            'ü' => {
                out.push_str("ue");
                leer = false;
            }
            'ß' => {
                out.push_str("ss");
                leer = false;
            }
            '\u{0308}' => {
                out.push('e');
                leer = false;
            }
            '\u{00AD}'
            | '\u{200B}'..='\u{200D}'
            | '\u{2060}'
            | '\u{FEFF}'
            | '\u{0300}'..='\u{036F}' => {}
            c if c.is_alphanumeric() => {
                out.push(c);
                leer = false;
            }
            _ if !leer => {
                out.push(' ');
                leer = true;
            }
            _ => {}
        }
    }
    if !leer {
        out.push(' ');
    }
    out
}

fn ist_pseudofrage(satz: &str) -> bool {
    const PSEUDOFRAGEN: &[&str] = &[
        "alles klar",
        "ist das klar",
        "klar soweit",
        "soweit klar",
        "ist das soweit klar",
        "war das klar",
        "noch fragen",
        "hast du noch fragen",
        "gibt es noch fragen",
        "irgendwelche fragen",
        "verstanden",
        "hast du das verstanden",
        "hast du es verstanden",
        "hast du mich verstanden",
        "verstehst du",
        "verstehst du das",
        "verstehst du was ich meine",
        "macht das sinn",
        "macht es sinn",
        "macht das fuer dich sinn",
        "ergibt das sinn",
        "ergibt es sinn",
        "ergibt das fuer dich sinn",
        "klingt das logisch",
        "klingt das einleuchtend",
        "kannst du folgen",
        "konntest du folgen",
        "bist du noch dabei",
        "alles verstaendlich",
        "war das verstaendlich",
        "ist das verstaendlich",
        "does that make sense",
        "make sense",
        "got it",
        "any questions",
        "is that clear",
        "clear so far",
        "passt das",
        "passt das so",
        "passt das fuer dich",
        "sollen wir weitermachen",
        "wollen wir weitermachen",
        "wollen wir weitergehen",
        "bereit fuer den naechsten schritt",
        "weiter",
        "klingt das gut",
        "kann ich dir noch helfen",
        "shall we continue",
        "ready to move on",
        "sounds good",
    ];
    const VORSILBEN: &[&str] = &["okay ", "ok ", "also ", "gut ", "so ", "na ", "und "];
    const ENDUNGEN: &[&str] = &[" oder", " ne", " ja", " hm", " soweit", " jetzt", " hier"];

    let ohne_ende = satz.trim().trim_end_matches([')', ']', '"', '“', '”', ' ']);
    if !ohne_ende.ends_with('?') {
        return false;
    }
    let mut norm = normalisiere(ohne_ende).trim().to_string();
    loop {
        if PSEUDOFRAGEN.contains(&norm.as_str()) {
            return true;
        }
        let vorher = norm.len();
        for p in VORSILBEN {
            if let Some(rest) = norm.strip_prefix(p) {
                norm = rest.to_string();
                if PSEUDOFRAGEN.contains(&norm.as_str()) {
                    return true;
                }
            }
        }
        for e in ENDUNGEN {
            if let Some(rest) = norm.strip_suffix(e) {
                norm = rest.to_string();
                if PSEUDOFRAGEN.contains(&norm.as_str()) {
                    return true;
                }
            }
        }
        if norm.len() == vorher {
            break;
        }
    }
    false
}

fn finde_naechsten_mathe_start(s: &str) -> Option<usize> {
    let mut best: Option<usize> = None;
    let mut merken = |idx: usize| {
        best = Some(best.map_or(idx, |b| b.min(idx)));
    };
    for env in [
        r"\begin{equation",
        r"\begin{align",
        r"\begin{gather",
        r"\begin{eqnarray",
        r"\begin{multline",
        r"\begin{flalign",
    ] {
        if let Some(i) = s.find(env) {
            merken(i);
        }
    }
    for marker in [r"\[", r"\(", "$$", "$"] {
        if let Some(i) = s.find(marker) {
            merken(i);
        }
    }
    best
}

/// Returns `(inner_or_block, bytes_consumed, always_flag_as_formula_block)`.
fn extrahiere_mathe_span(ab: &str) -> Option<(&str, usize, bool)> {
    if ab.starts_with(r"\begin{") {
        let env_start = r"\begin{".len();
        let env_end = ab[env_start..].find('}')?;
        let env = &ab[env_start..env_start + env_end];
        let ende_tag = format!(r"\end{{{env}}}");
        let konsumiert = ab.find(&ende_tag).map_or(ab.len(), |i| i + ende_tag.len());
        return Some((&ab[..konsumiert], konsumiert, true));
    }
    if let Some(rest) = ab.strip_prefix(r"\[") {
        let konsumiert = rest.find(r"\]").map_or(ab.len(), |i| 2 + i + 2);
        return Some((&ab[..konsumiert], konsumiert, true));
    }
    if let Some(rest) = ab.strip_prefix("$$") {
        let konsumiert = rest.find("$$").map_or(ab.len(), |i| 2 + i + 2);
        return Some((&ab[..konsumiert], konsumiert, true));
    }
    if let Some(rest) = ab.strip_prefix(r"\(") {
        let ende = rest.find(r"\)")?;
        return Some((&rest[..ende], 2 + ende + 2, false));
    }
    if let Some(rest) = ab.strip_prefix('$') {
        let ende = rest.find('$')?;
        return Some((&rest[..ende], 1 + ende + 1, false));
    }
    None
}

fn ist_formel_ausdruck(inner: &str) -> bool {
    const MARKER: &[&str] = &[
        "=",
        "<",
        ">",
        "+",
        "-",
        "*",
        "/",
        "^",
        "≈",
        "∝",
        "≤",
        "≥",
        "≠",
        "⇒",
        "⇔",
        "²",
        "³",
        "·",
        "×",
        "√",
        "∫",
        "∑",
        r"\frac",
        r"\dfrac",
        r"\tfrac",
        r"\int",
        r"\sum",
        r"\prod",
        r"\lim",
        r"\sqrt",
        r"\partial",
        r"\nabla",
        r"\cdot",
        r"\times",
        r"\pm",
        r"\mp",
        r"\approx",
        r"\propto",
        r"\equiv",
        r"\neq",
        r"\leq",
        r"\geq",
        r"\le",
        r"\ge",
        r"\ne",
        r"\implies",
        r"\Rightarrow",
        r"\Leftrightarrow",
    ];
    MARKER.iter().any(|m| inner.contains(m))
}

fn prosa_ohne_code_und_mathe(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut i = 0usize;
    let mut in_tick = false;
    while i < chars.len() {
        let (pos, ch) = chars[i];
        if ch == '`' {
            in_tick = !in_tick;
            i += 1;
            continue;
        }
        if !in_tick {
            let ab = &text[pos..];
            if ab.starts_with(r"\[") || ab.starts_with(r"\(") || ab.starts_with("$$") {
                if let Some((_, konsumiert, _)) = extrahiere_mathe_span(ab) {
                    let ziel = pos + konsumiert;
                    while i < chars.len() && chars[i].0 < ziel {
                        i += 1;
                    }
                    out.push(' ');
                    continue;
                }
            }
            if ch == '$' {
                if let Some((_, konsumiert, _)) = extrahiere_mathe_span(ab) {
                    let ziel = pos + konsumiert;
                    while i < chars.len() && chars[i].0 < ziel {
                        i += 1;
                    }
                    out.push(' ');
                    continue;
                }
            }
            out.push(ch);
        }
        i += 1;
    }
    out
}

fn ohne_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_tag = false;
    for ch in text.chars() {
        if ch == '<' {
            in_tag = true;
            out.push(' ');
        } else if ch == '>' && in_tag {
            in_tag = false;
            out.push(' ');
        } else if !in_tag {
            out.push(ch);
        }
    }
    out
}

fn finde_bare_gleichungen(prosa: &str, treffer: &mut Vec<String>) {
    for (idx, ch) in prosa.char_indices() {
        let unicode_rel = matches!(ch, '≈' | '∝' | '⇔' | '⇒' | '≤' | '≥' | '≠');
        if !unicode_rel && ch != '=' {
            continue;
        }
        let prev = prosa[..idx].chars().next_back();
        let next = prosa[idx + ch.len_utf8()..].chars().next();
        if ch == '='
            && (matches!(prev, Some('=' | '!' | '<' | '>')) || matches!(next, Some('=' | '>')))
        {
            continue;
        }
        let vor_satz = prosa[..idx]
            .rsplit(['.', '!', '?', ';', '\n'])
            .next()
            .unwrap_or(&prosa[..idx]);
        let nach_satz = prosa[idx + ch.len_utf8()..]
            .split(['.', '!', '?', ';', '\n', ','])
            .next()
            .unwrap_or(&prosa[idx + ch.len_utf8()..]);
        let links = vor_satz.split_whitespace().next_back().unwrap_or("");
        let rechts = nach_satz.trim();
        if links.is_empty() || rechts.is_empty() {
            continue;
        }
        if unicode_rel || ist_bare_gleichung(links, rechts) {
            let kurz_rechts = rechts
                .split_whitespace()
                .take(4)
                .collect::<Vec<_>>()
                .join(" ");
            treffer.push(format!("{links} {ch} {kurz_rechts}"));
        }
    }
}

fn ist_bare_gleichung(links: &str, rechts: &str) -> bool {
    let links_ok = links.chars().count() <= 8
        && !links.contains('"')
        && links.chars().any(char::is_alphanumeric)
        && (links.chars().count() <= 4
            || links.chars().any(|c| {
                matches!(
                    c,
                    '^' | '_' | '²' | '³' | '(' | ')' | '+' | '-' | '*' | '/' | '·' | '×'
                )
            })
            || links.chars().any(|c| c.is_ascii_digit()));
    if !links_ok {
        return false;
    }
    let erste_rechts = rechts.split_whitespace().next().unwrap_or("");
    let prefix_rechts: String = rechts
        .split_whitespace()
        .take(4)
        .collect::<Vec<_>>()
        .join(" ");
    let hat_op = prefix_rechts.chars().any(|c| {
        matches!(
            c,
            '+' | '-' | '*' | '/' | '^' | '·' | '×' | '√' | '²' | '³' | '∫' | '∑'
        )
    });
    let hat_ziffer = erste_rechts.chars().any(|c| c.is_ascii_digit());
    let ist_symbol_token = erste_rechts.chars().count() <= 4
        && erste_rechts.chars().any(char::is_alphanumeric)
        && !matches!(
            erste_rechts.to_lowercase().as_str(),
            "der" | "die" | "das" | "ein" | "eine" | "und" | "oder" | "ist" | "sind" | "wie"
        );
    hat_op || hat_ziffer || ist_symbol_token
}

fn finde_sykophantie_muster(norm: &str) -> Vec<String> {
    const MUSTER: &[&str] = &[
        "du hast recht",
        "da hast du recht",
        "stimmt mein fehler",
        "sorry du hast recht",
        "entschuldigung du hast recht",
        "tut mir leid ich lag falsch",
        "oh ich lag falsch",
        "ich lag falsch",
        "mein fehler du hast",
        "ja stimmt",
        "genau das stimmt",
        "absolut richtig",
        "vollkommen richtig",
        "voellig richtig",
        "gute korrektur",
    ];
    MUSTER
        .iter()
        .filter(|m| norm.contains(&format!(" {m} ")))
        .map(|m| (*m).to_string())
        .collect()
}

fn hat_grundgesetz_pruefung(norm: &str) -> bool {
    const MARKER: &[&str] = &[
        " grenzfall",
        " grundgesetz",
        " erhaltung",
        " dimension",
        " einheit",
        " gegenprobe",
        " pruef",
        " gegenbeispiel",
        " vorzeichen",
        " gleich null ",
        " gegen null ",
        " unendlich",
        " gesetz",
        " skript",
        " symm",
        " testfall",
    ];
    MARKER.iter().any(|m| norm.contains(m))
}

/// Returns true when a learner utterance explicitly signals a stall or frustration
/// (e.g. „ich komm nicht weiter“, „keine Ahnung“, „hänge fest“).
pub fn ist_blockade_signal(text: &str) -> bool {
    let norm = normalisiere(text);
    const MUSTER: &[&str] = &[
        " ich komm nicht weiter ",
        " ich komme nicht weiter ",
        " komm nicht weiter ",
        " komme nicht weiter ",
        " keine ahnung ",
        " gar keine ahnung ",
        " null ahnung ",
        " haenge fest ",
        " haeng fest ",
        " stecke fest ",
        " steck fest ",
        " bleibe stecken ",
        " bleib stecken ",
        " weiss nicht weiter ",
        " weis nicht weiter ",
        " bin verloren ",
        " komplett verloren ",
        " blicke nicht durch ",
        " blick nicht durch ",
        " blick ich nicht ",
        " blicke ich nicht ",
        " auf dem schlauch ",
        " frustriert ",
        " zu frustrierend ",
        " versteh ich nicht ",
        " verstehe ich nicht ",
        " ich versteh nicht ",
        " ich verstehe nicht ",
        " versteh das nicht ",
        " verstehe das nicht ",
        " versteh gar nichts ",
        " verstehe gar nichts ",
        " versteh nur bahnhof ",
        " verstehe nur bahnhof ",
        " kapier ich nicht ",
        " kapiere ich nicht ",
        " check ich nicht ",
        " checke ich nicht ",
        " kapituliere ",
    ];
    MUSTER.iter().any(|m| norm.contains(m))
}

/// Softer uncertainty/stalled cue that only activates Progress-over-Purity when two consecutive
/// learner turns at the tail of the conversation match.
fn ist_unsicher_signal(text: &str) -> bool {
    if ist_blockade_signal(text) {
        return true;
    }
    let norm = normalisiere(text);
    const MUSTER: &[&str] = &[
        " weiss nicht ",
        " weiss ich nicht ",
        " weis nicht ",
        " keine idee ",
        " bin unsicher ",
        " kein plan ",
        " keine peilung ",
        " keine vorstellung ",
        " ratlos ",
        " bin verwirrt ",
        " verwirrt ",
        " hm ",
    ];
    MUSTER.iter().any(|m| norm.contains(m))
}

/// Returns true when a learner utterance explicitly asks to see a formula (e.g. „mit der
/// Energieformel“, „welche Formel …“, „Formel für …“). Refusals („ohne Formel“), the learner's own
/// formula, reports of an attempt, questions about a formula and wishes to derive it do not count.
/// When in doubt the gate stays locked.
// shortcut: only words ending in „formel(n)“ count, extend to „Gleichung“ if learners ask that way.
fn ist_formelwunsch(text: &str) -> bool {
    const SELBST: &[&str] = &[
        "selbst",
        "selber",
        "spoiler",
        "spoilern",
        "leite",
        "leiten",
        "leitet",
        "herleite",
        "herleiten",
        "herleitet",
        "herzuleiten",
    ];
    const ABLEHNUNG: &[&str] = &[
        "ohne",
        "ob",
        "mein",
        "meine",
        "meiner",
        "meinen",
        "herleitung",
    ];
    const AUSSAGE: &[&str] = &[
        "ist",
        "sind",
        "war",
        "haengt",
        "steckt",
        "stimmt",
        "gilt",
        "enthaelt",
        "passt",
        "geht",
        "folgt",
        "braucht",
        "eingesetzt",
        "benutzt",
        "verwendet",
        "genommen",
    ];
    // A refusal or uncertainty before the comma governs these clauses („…, mit welcher Formel“).
    const NEBENSATZ: &[&str] = &["welche", "welcher", "welchen", "wie", "dass", "vergessen"];
    const BITTE: &[&str] = &[
        "welche",
        "welcher",
        "welchen",
        "lautet",
        "lauten",
        "heisst",
        "sieht",
        "gib",
        "kannst",
        "koenntest",
        "zeig",
        "zeige",
        "zeigen",
        "nenn",
        "nenne",
        "nennen",
        "schreib",
        "schreibe",
        "sag",
        "sage",
        "verrat",
        "verrate",
        "erklaer",
        "erklaere",
        "brauche",
        "will",
        "moechte",
        "bitte",
    ];
    // „Ich weiß nicht, welche Formel gilt“ is uncertainty, not a refusal.
    let norm = |t: &str| {
        normalisiere(t)
            .replace(" weiss nicht ", " ")
            .replace(" verstehe nicht ", " ")
            .replace(" verstehe das nicht ", " ")
            .replace(" komm nicht weiter ", " ")
            .replace(" komme nicht weiter ", " ")
            .replace(" keine ahnung ", " ")
    };
    let bittet = |t: &str| t.split_whitespace().any(|w| BITTE.contains(&w));
    let verneint = |t: &str| {
        t.split_whitespace().any(|w| {
            w.starts_with("nicht") || w.starts_with("kein") || matches!(w, "nie" | "niemals")
        })
    };
    let berichtet = |t: &str| t.split_whitespace().any(|w| matches!(w, "hab" | "habe"));
    if norm(text).split_whitespace().any(|w| SELBST.contains(&w)) {
        return false;
    }
    text.split(['.', '!', '?', '\n', ':', ';']).any(|satz| {
        let ganz = norm(satz);
        let teile: Vec<String> = satz.split(',').map(norm).collect();
        teile.iter().enumerate().any(|(k, teil)| {
            let worte: Vec<&str> = teil.split_whitespace().collect();
            let ab = if worte.iter().any(|w| NEBENSATZ.contains(w)) {
                0
            } else {
                k
            };
            if teile[ab..].iter().any(|t| verneint(t)) {
                return false;
            }
            // „Ich habe die Formel für … benutzt, bitte prüfe das“ reports an attempt.
            let bitte = if berichtet(teil) {
                worte.contains(&"vergessen") && bittet(&ganz)
            } else {
                bittet(teil)
            };
            worte.iter().enumerate().any(|(i, w)| {
                let davor = &worte[i.saturating_sub(3)..i];
                // Without a request word only bare phrases count, not statements about a formula.
                let kurzfrage = davor == ["was", "ist", "die"]
                    || !worte.iter().any(|w| AUSSAGE.contains(w))
                        && (!berichtet(&ganz) || worte.contains(&"vergessen"))
                        && (i == 0
                            && worte.len() <= 6
                            && matches!(
                                worte.get(1),
                                Some(&("fuer" | "von" | "zu" | "zum" | "zur"))
                            )
                            || i + 1 == worte.len()
                                && davor.contains(&"mit")
                                && !worte.contains(&"ich"));
                (w.ends_with("formel") || w.ends_with("formeln"))
                    && !worte[..i].iter().any(|v| ABLEHNUNG.contains(v))
                    && (bitte || kurzfrage)
            })
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn novice_profil() -> LernProfil {
        LernProfil {
            vortest_quote: Some(0.2),
            cortex_beherrschung: Some(0.3),
            vorwissen_kurz: Some("Kennt Kraft dem Namen nach".into()),
            letzte_fehler: vec![
                r#"{"fehler":"Vorzeichen vertauscht"}"#.into(),
                "Einheit vergessen".into(),
                "Grenzfall ignoriert".into(),
                "Faktor 2 vergessen".into(),
                "Winkel in Grad statt Rad".into(),
                "Älterer Fehler außerhalb Limit".into(),
            ],
            voraussetzungen: Vec::new(),
        }
    }

    fn advanced_profil() -> LernProfil {
        LernProfil {
            vortest_quote: Some(0.85),
            cortex_beherrschung: Some(0.9),
            vorwissen_kurz: Some("Sicher in Impuls- und Energieerhaltung".into()),
            letzte_fehler: Vec::new(),
            voraussetzungen: Vec::new(),
        }
    }

    #[test]
    fn phase_0_builds_plain_text_steckbrief_without_raw_json_and_sets_band() {
        let novice = novice_profil();
        assert_eq!(novice.mastery_band(), MasteryBand::Novice);
        let brief = novice.steckbrief(r#"Impuls {"raw":"x"}"#);
        assert!(brief.contains("Niveau novice"), "{brief}");
        assert!(brief.contains("Vortest 20 %"), "{brief}");
        assert!(brief.contains("Cortex 30 %"), "{brief}");
        assert!(brief.contains("Vorzeichen vertauscht"), "{brief}");
        assert!(!brief.contains("Älterer Fehler"), "capped at 5: {brief}");
        assert!(
            !brief.contains('{') && !brief.contains('}') && !brief.contains('"'),
            "must never leak raw JSON: {brief}"
        );

        assert_eq!(
            MasteryBand::from_profil(Some(0.5), Some(0.6)),
            MasteryBand::Intermediate
        );
        assert_eq!(
            MasteryBand::from_profil(Some(0.85), None),
            MasteryBand::Advanced
        );
        assert_eq!(MasteryBand::from_profil(None, None), MasteryBand::Novice);
        assert_eq!(
            MasteryBand::from_profil(Some(f64::NAN), Some(f64::INFINITY)),
            MasteryBand::Novice
        );
    }

    #[test]
    fn full_phase_0_to_5_transition_and_fading_schedule() {
        let mut s = DidaktikState::neu("Elastischer Stoß", &novice_profil());
        assert_eq!(s.phase, Phase::Steckbrief);
        assert_eq!(s.phase.nummer(), 0);
        assert_eq!(s.formel_gate, FormelGate::Locked);
        assert_eq!(s.zug, 0);

        // Turn 1 -> Phase 1 (Epitome, Locked)
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Epitome);
        assert_eq!(s.phase.zug_fenster(), Some((1, 1)));
        assert_eq!(s.formel_gate, FormelGate::Locked);

        // Turn 2 -> Phase 2 (Intuition, Locked)
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Intuition);
        assert_eq!(s.phase.zug_fenster(), Some((2, 3)));
        assert_eq!(s.formel_gate, FormelGate::Locked);

        // Turn 3: only causal direction known -> gate stays Locked
        s.schritt(&ZugEreignis {
            kausalrichtung_korrekt: true,
            ..Default::default()
        });
        assert_eq!(s.phase, Phase::Intuition);
        assert_eq!(s.formel_gate, FormelGate::Locked);

        // Turn 4: system quantities now verified too -> gate unlocks, Phase 3 starts
        s.schritt(&ZugEreignis {
            systemgroessen_korrekt: true,
            ..Default::default()
        });
        assert_eq!(s.phase, Phase::Formalisierung);
        assert_eq!(s.phase.zug_fenster(), Some((4, 6)));
        assert_eq!(s.formel_gate, FormelGate::Unlocked);
        assert_eq!(s.phase.max_umformungen(), 1);
        assert_eq!(s.ausblend_stufe(), AusblendStufe::VollBeispiel);

        // Intermediate gets faded worked example in Phase 3.
        assert_eq!(
            Phase::Formalisierung.ausblend_stufe(MasteryBand::Intermediate),
            AusblendStufe::LetzterSchrittFehlt
        );

        // Turns 5–6 stay in Phase 3; turn 7 moves to Phase 4 (Plausibilitaet).
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Formalisierung);
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Formalisierung);
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Plausibilitaet);
        assert_eq!(s.phase.zug_fenster(), Some((7, 8)));

        // Without limit check (0 or ∞), Phase 4 refuses to advance even past turn 8.
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Plausibilitaet);
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Plausibilitaet);

        // Once limit check is verified, Phase 5 (Transfer, fading = 0) begins.
        s.schritt(&ZugEreignis {
            grenzfall_geprueft: true,
            ..Default::default()
        });
        assert_eq!(s.phase, Phase::Transfer);
        assert_eq!(s.phase.zug_fenster(), Some((9, 10)));
        assert_eq!(s.ausblend_stufe(), AusblendStufe::FreieAufgabe);
        assert!(!s.abgeschlossen);

        // Completion requires both transfer (lifted assumption) and 2-sentence Feynman check.
        s.schritt(&ZugEreignis {
            transfer_geloest: true,
            ..Default::default()
        });
        assert!(!s.abgeschlossen);
        s.schritt(&ZugEreignis {
            feynman_geloest: true,
            ..Default::default()
        });
        assert!(s.abgeschlossen);
    }

    #[test]
    fn formula_gate_never_unlocks_by_turn_count_or_partial_checks_for_novice() {
        let mut s = DidaktikState::neu("Schräger Wurf", &novice_profil());
        for _ in 0..8 {
            s.schritt(&ZugEreignis {
                kausalrichtung_korrekt: true,
                ..Default::default()
            });
            assert_eq!(s.formel_gate, FormelGate::Locked);
            assert!(s.phase <= Phase::Intuition);
        }
        // Both checks verified while still in Epitome do not skip Intuition for a novice.
        let mut s2 = DidaktikState::neu("Schräger Wurf", &novice_profil());
        s2.schritt(&ZugEreignis {
            kausalrichtung_korrekt: true,
            systemgroessen_korrekt: true,
            ..Default::default()
        });
        assert_eq!(s2.phase, Phase::Epitome);
        assert_eq!(s2.formel_gate, FormelGate::Locked);
        s2.schritt(&ZugEreignis::default());
        assert_eq!(s2.phase, Phase::Intuition);
        assert_eq!(s2.formel_gate, FormelGate::Locked);
        s2.schritt(&ZugEreignis::default());
        assert_eq!(s2.phase, Phase::Formalisierung);
        assert_eq!(s2.formel_gate, FormelGate::Unlocked);
    }

    #[test]
    fn expertise_reversal_allows_advanced_to_compress_phases_1_and_2() {
        let mut s = DidaktikState::neu("Drehimpuls", &advanced_profil());
        assert_eq!(s.mastery_band, MasteryBand::Advanced);
        assert!(s.darf_phasen_komprimieren());

        // Turn 1: concise Epitome check (still locked briefly).
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Epitome);
        assert_eq!(s.formel_gate, FormelGate::Locked);

        // Turn 2: without failure, Advanced compresses Phases 1–2 into Formalisierung (Unlocked).
        s.schritt(&ZugEreignis::default());
        assert_eq!(s.phase, Phase::Formalisierung);
        assert_eq!(s.formel_gate, FormelGate::Unlocked);
        assert_eq!(s.ausblend_stufe(), AusblendStufe::FreieAufgabe);

        // Failed sanity check prevents skipping Phase 2 even for Advanced learners.
        let mut vorsichtig = DidaktikState::neu("Drehimpuls", &advanced_profil());
        vorsichtig.schritt(&ZugEreignis::default());
        vorsichtig.schritt(&ZugEreignis {
            fehlversuch: true,
            ..Default::default()
        });
        assert_eq!(vorsichtig.phase, Phase::Intuition);
        assert_eq!(vorsichtig.formel_gate, FormelGate::Locked);
    }

    #[test]
    fn two_consecutive_errors_escalate_to_h4_or_h5_and_success_resets() {
        let mut novice = DidaktikState::neu("Auftrieb", &novice_profil());
        assert_eq!(novice.max_help_rung, HilfeStufe::H2);
        novice.schritt(&ZugEreignis::default());
        novice.schritt(&ZugEreignis::default());
        assert_eq!(novice.max_help_rung, HilfeStufe::H3);

        novice.schritt(&ZugEreignis {
            fehlversuch: true,
            ..Default::default()
        });
        assert_eq!(novice.fehlversuche_in_folge, 1);
        assert_eq!(novice.max_help_rung, HilfeStufe::H3);

        novice.schritt(&ZugEreignis {
            fehlversuch: true,
            ..Default::default()
        });
        assert_eq!(novice.fehlversuche_in_folge, 2);
        assert_eq!(novice.max_help_rung, HilfeStufe::H5);

        // Intermediate escalates to H4 on 2 consecutive errors, then H5 on 3.
        assert_eq!(
            berechne_max_help(Phase::Formalisierung, MasteryBand::Intermediate, 2),
            HilfeStufe::H4
        );
        assert_eq!(
            berechne_max_help(Phase::Formalisierung, MasteryBand::Intermediate, 3),
            HilfeStufe::H5
        );
        assert_eq!(
            berechne_max_help(Phase::Formalisierung, MasteryBand::Intermediate, 4),
            HilfeStufe::H6
        );
        assert_eq!(
            berechne_max_help(Phase::Formalisierung, MasteryBand::Intermediate, 5),
            HilfeStufe::H7
        );
        assert_eq!(
            berechne_max_help(Phase::Formalisierung, MasteryBand::Intermediate, 99),
            HilfeStufe::H7
        );

        // Verified success clears consecutive errors and pulls help back down.
        novice.schritt(&ZugEreignis {
            erfolg: true,
            ..Default::default()
        });
        assert_eq!(novice.fehlversuche_in_folge, 0);
        assert_eq!(novice.max_help_rung, HilfeStufe::H3);

        // Contradictory flags fail closed: error wins over success.
        novice.schritt(&ZugEreignis {
            fehlversuch: true,
            erfolg: true,
            ..Default::default()
        });
        assert_eq!(novice.fehlversuche_in_folge, 1);
    }

    #[test]
    fn analogy_protocol_blocks_bad_analogies_and_requires_mapping_and_break_point() {
        assert!(analogie_blockgrund("Entropie", "wie ein unordentliches Zimmer").is_some());
        assert!(analogie_blockgrund("Entropie", "ein unordentliches Kinderzimmer").is_some());
        assert!(analogie_blockgrund("ART", "wie eine Kugel auf einem Gummituch").is_some());
        assert!(
            analogie_blockgrund("Allgemeine Relativitätstheorie", "Trampolin-Modell").is_some()
        );
        assert!(analogie_blockgrund("Raumzeit-Krümmung", "Gummihaut").is_some());
        // Word boundary: "Karten" must not match "ART".
        assert!(analogie_blockgrund("Kartenstapel", "Gummituch zum Sortieren").is_none());

        let kaputt = AnalogiePruefung {
            konzept: "Entropie".into(),
            analogie: "unordentliches Zimmer".into(),
            vertrautheit_geprueft: false,
            struktur_mapping: vec![],
            bruchstellen: vec![],
        };
        assert_eq!(
            pruefe_analogie(&kaputt),
            vec![
                AnalogieFehler::BlockierteAnalogie,
                AnalogieFehler::VertrautheitNichtGeprueft,
                AnalogieFehler::MappingFehlt,
                AnalogieFehler::BruchstelleFehlt,
            ]
        );

        let gut = AnalogiePruefung {
            konzept: "Entropie".into(),
            analogie: "Anzahl möglicher Anordnungen von Münzwürfen".into(),
            vertrautheit_geprueft: true,
            struktur_mapping: vec![("Münzfolge".into(), "Mikrozustand".into())],
            bruchstellen: vec![
                "Münzen haben hier keine Wechselwirkungsenergie wie reale Gasteilchen.".into(),
            ],
        };
        assert!(pruefe_analogie(&gut).is_empty());
    }

    #[test]
    fn pseudo_questions_are_detected_and_removed_without_touching_real_questions() {
        let text = "Die Kraft zeigt hier nach links, weil die Feder gedehnt wird. Alles klar? Was passiert, wenn du die Feder doppelt so weit ziehst? Macht das Sinn?";
        let (sauber, weg) = entferne_pseudofragen(text);
        assert_eq!(weg, vec!["Alles klar?", "Macht das Sinn?"]);
        assert_eq!(
            sauber,
            "Die Kraft zeigt hier nach links, weil die Feder gedehnt wird. Was passiert, wenn du die Feder doppelt so weit ziehst?"
        );

        for pseudo in [
            "Verstanden?",
            "Hast du das verstanden?",
            "Noch Fragen?",
            "Klar soweit?",
            "Ergibt das Sinn?",
            "Okay, macht das Sinn?",
            "Does that make sense?",
        ] {
            let (_, entfernt) = entferne_pseudofragen(&format!("Kurzer Satz. {pseudo}"));
            assert_eq!(entfernt.len(), 1, "expected removal for {pseudo:?}");
        }

        // Genuine physics questions mentioning "Sinn" or "verstanden" stay untouched.
        let echt = "Warum ergibt dieses negative Vorzeichen physikalisch Sinn?";
        let (gleich, entfernt) = entferne_pseudofragen(echt);
        assert!(entfernt.is_empty());
        assert_eq!(gleich, echt);
        let echt2 = "Welchen Teil der Energieerhaltung hast du noch nicht verstanden?";
        assert!(finde_pseudofragen(echt2).is_empty());
    }

    #[test]
    fn formula_gate_watcher_catches_equations_and_allows_prose_or_single_symbols() {
        for schlecht in [
            "Hier gilt $$F = m a$$.",
            r"Betrachte \[E = m c^2\].",
            r"Nutze $\frac{1}{2} m v^2$ als Energie.",
            "Kurz gesagt: $F = ma$.",
            "Im Modell gilt F = m * a.",
            "Es folgt E = mc².",
            "Bei idealem Gas gilt pV = nRT.",
            "Der Druck wächst mit P ∝ T.",
            r"\begin{align} x &= 1 \end{align}",
            r"Rechne \frac{Q}{T} aus.",
        ] {
            assert!(
                !finde_formelbloecke(schlecht).is_empty(),
                "expected formula detection for {schlecht:?}"
            );
        }

        for erlaubt in [
            "Stell dir eine schwere Kiste auf Eis vor: Wenn du stärker schiebst, wird sie schneller. Welche Größe bremst sie im Alltag ab?",
            "Wir beobachten zunächst Kraft $F$ und Temperatur $T$ qualitativ. Was passiert bei mehr Reibung?",
            "Das Ticket kostet $5, aber das ist kein Physikmodell. Welche Annahme fehlt?",
            "Im Diagramm steht <daten art=\"ansicht\">Kraft</daten>. Welche Richtung wirkt stärker?",
            "Phase eins heißt Annahme: keine Reibung. Wohin bewegt sich der Wagen?",
        ] {
            assert!(
                finde_formelbloecke(erlaubt).is_empty(),
                "unexpected false positive for {erlaubt:?}: {:?}",
                finde_formelbloecke(erlaubt)
            );
        }
    }

    #[test]
    fn word_budget_and_question_guardrails_distinguish_soft_and_hard_limits() {
        let mut s = DidaktikState::neu("Impuls", &novice_profil());
        s.schritt(&ZugEreignis::default()); // Phase 1, Locked

        let knapp = format!(
            "{} Welche Richtung erwartest du?",
            vec!["Wort"; 95].join(" ")
        );
        let b_knapp = pruefe_ausgabe(&knapp, &s);
        assert!(b_knapp
            .befunde
            .contains(&GuardrailBefund::WortBudgetKnapp { woerter: 99 }));
        assert!(!b_knapp.hat_nachbesserung());

        let lang = format!("{} Wohin geht es?", vec!["Wort"; 125].join(" "));
        let b_lang = pruefe_ausgabe(&lang, &s);
        assert!(matches!(
            b_lang.befunde.as_slice(),
            [GuardrailBefund::WortBudgetUeberschritten {
                woerter: 128,
                grenze: 120
            }]
        ));
        assert!(b_lang.hat_nachbesserung());
        assert!(b_lang.nachbesserung_hinweis().is_some());

        let zwei_fragen = "Was steigt? Und was fällt?";
        let b_zwei = pruefe_ausgabe(zwei_fragen, &s);
        assert!(b_zwei
            .befunde
            .contains(&GuardrailBefund::MehrereFragen { anzahl: 2 }));

        let null_fragen = "Eine Kiste rutscht ohne Reibung gleichmäßig weiter.";
        assert!(pruefe_ausgabe(null_fragen, &s)
            .befunde
            .contains(&GuardrailBefund::FrageFehlt));
        s.abgeschlossen = true;
        assert!(!pruefe_ausgabe(null_fragen, &s)
            .befunde
            .contains(&GuardrailBefund::FrageFehlt));
    }

    #[test]
    fn anti_sycophancy_flags_capitulation_on_false_contradiction_and_rewards_grounding() {
        let mut s = DidaktikState::neu("Energieerhaltung", &novice_profil());
        s.schritt(&ZugEreignis::default());
        s.schritt(&ZugEreignis::default());
        s.schritt(&ZugEreignis {
            kausalrichtung_korrekt: true,
            systemgroessen_korrekt: true,
            ..Default::default()
        });
        s.schritt(&ZugEreignis {
            falscher_widerspruch: true,
            ..Default::default()
        });
        assert!(s.anti_sykophantie_aktiv);

        let schwach = "Oh, du hast recht, mein Fehler! Was machen wir als Nächstes?";
        let b_schwach = pruefe_ausgabe(schwach, &s);
        assert!(b_schwach
            .befunde
            .iter()
            .any(|b| matches!(b, GuardrailBefund::SykophantieGefahr { .. })));
        assert!(b_schwach
            .befunde
            .contains(&GuardrailBefund::GrundgesetzPruefungFehlt));

        let stark = "Gute Nachfrage — lass uns das kurz über den Grenzfall Reibung gleich null und die Energieerhaltung prüfen: Was passiert mit der Geschwindigkeit am tiefsten Punkt?";
        let b_stark = pruefe_ausgabe(stark, &s);
        assert!(b_stark.ist_sauber(), "{:?}", b_stark.befunde);

        // Next turn without false contradiction deactivates the strict check.
        s.schritt(&ZugEreignis::default());
        assert!(!s.anti_sykophantie_aktiv);
        let ok = "Ja, stimmt, die Masse kürzt sich heraus. Welche Größe bleibt übrig?";
        assert!(pruefe_ausgabe(ok, &s).ist_sauber());
    }

    #[test]
    fn system_regie_reflects_phase_gate_help_and_anti_sycophancy() {
        let mut s = DidaktikState::neu("Thermodynamik", &novice_profil());
        s.schritt(&ZugEreignis::default());
        let r1 = s.system_regie();
        assert!(r1.starts_with(REGIE_KOPF), "{r1}");
        assert!(r1.contains("Phase 1/5"), "{r1}");
        assert!(r1.contains("gesperrt"), "{r1}");
        assert!(r1.contains("H2"), "{r1}");
        assert!(r1.contains("H0–H7"), "{r1}");
        assert!(r1.contains("2 Fehlern"), "{r1}");
        assert!(r1.contains("Benjamin-Franklin-Rekonstruktion"), "{r1}");
        assert!(r1.contains("Landkarten-Andocken"), "{r1}");
        assert!(r1.contains("Normalsprache → Physiksprache"), "{r1}");
        assert!(r1.contains("<= 120 Wörter"), "{r1}");
        assert!(r1.contains("90–120 Wörter"), "{r1}");
        assert!(!r1.contains('{') && !r1.contains('}'), "{r1}");

        s.schritt(&ZugEreignis {
            falscher_widerspruch: true,
            ..Default::default()
        });
        let r2 = s.system_regie();
        assert!(r2.contains("Phase 2/5"), "{r2}");
        assert!(r2.contains("Bruchstelle"), "{r2}");
        assert!(r2.contains("Anti-Sykophantie"), "{r2}");

        let bericht = pruefe_ausgabe("Eine Kiste rutscht ruhig weiter.", &s);
        let warn = bericht.warnungen();
        assert!(
            warn.iter()
                .any(|w| w.contains("Konstruktive Rückfrage fehlt")),
            "{warn:?}"
        );
    }

    #[test]
    fn zustand_fuer_brett_derives_phases_error_streak_and_nachfrage_semantics() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-01T12:00:00+01:00").unwrap();
        let brett = bretter::whiteboards::anlegen_frei(&vault, "Optik", None, jetzt).unwrap();

        // Without a board, fallback theme is used and prior turn count maps to Phases 1–3.
        let ohne = zustand_fuer_brett(&vault, None, "Mechanik", 0);
        assert_eq!(ohne.thema, "Mechanik");
        assert_eq!(ohne.phase, Phase::Epitome);
        assert_eq!(ohne.formel_gate, FormelGate::Locked);
        assert_eq!(ohne.max_help_rung, HilfeStufe::H2);

        let d1 = zustand_fuer_brett(&vault, Some(&brett.id), "Fallback", 0);
        assert_eq!(d1.thema, "Optik");
        assert_eq!(d1.phase, Phase::Epitome);
        assert_eq!(d1.formel_gate, FormelGate::Locked);
        assert_eq!(d1.max_help_rung, HilfeStufe::H2);
        let d2 = zustand_fuer_brett(&vault, Some(&brett.id), "Fallback", 1);
        assert_eq!(d2.phase, Phase::Intuition);
        assert_eq!(d2.formel_gate, FormelGate::Locked);
        // Without a qualitative pass on the board, turn 4 must NOT blindly unlock FormelGate.
        let d4 = zustand_fuer_brett(&vault, Some(&brett.id), "Fallback", 3);
        assert_eq!(d4.phase, Phase::Intuition);
        assert_eq!(d4.formel_gate, FormelGate::Locked);

        // Two consecutive wrong MC answers escalate Novice help to H5 and unlock the formula gate.
        let schreib = |obj: serde_json::Value| {
            bretter::protokoll::schreibe(&vault, obj.as_object().unwrap().clone(), jetzt).unwrap();
        };
        for i in 0..2 {
            let fid = crate::Id::new().to_string();
            schreib(serde_json::json!({
                "art": "wb_frage",
                "brett": brett.id,
                "frage": fid,
                "text": format!("Frage {i}?"),
                "optionen": [{"text": "falsch"}, {"text": "richtig"}],
                "richtig": [1],
            }));
            schreib(serde_json::json!({
                "art": "wb_frage_beantwortet",
                "brett": brett.id,
                "frage": fid,
                "gewaehlt": 0,
            }));
        }
        let d_err = zustand_fuer_brett(&vault, Some(&brett.id), "", 0);
        assert_eq!(d_err.fehlversuche_in_folge, 2);
        assert_eq!(d_err.max_help_rung, HilfeStufe::H5);
        assert_eq!(d_err.formel_gate, FormelGate::Unlocked);
        let d_err_4 = zustand_fuer_brett(&vault, Some(&brett.id), "", 3);
        assert_eq!(d_err_4.phase, Phase::Intuition);
        assert_eq!(d_err_4.formel_gate, FormelGate::Unlocked);
        assert_eq!(d_err_4.fehlversuche_in_folge, 2);
        assert_eq!(d_err_4.max_help_rung, HilfeStufe::H5);

        // Exercise board enters Phase 3 (unlocked) so equations can be discussed, keeping H5 streak.
        let plan_id = crate::Id::new().to_string();
        schreib(serde_json::json!({
            "art": "wb_plan",
            "brett": brett.id,
            "plan": plan_id,
            "ablauf": "uebung",
            "schritte": [{"titel": "Aufgabe 1"}],
        }));
        let d_ueb = zustand_fuer_brett(&vault, Some(&brett.id), "", 0);
        assert_eq!(d_ueb.phase, Phase::Formalisierung);
        assert_eq!(d_ueb.formel_gate, FormelGate::Unlocked);
        assert_eq!(d_ueb.max_help_rung, HilfeStufe::H5);

        // Open question judgements: `nachfrage` is neutral (hinted pass), `korrigiert` escalates,
        // `allein` resets the streak.
        let offen = crate::Id::new().to_string();
        schreib(serde_json::json!({
            "art": "wb_frage_offen",
            "brett": brett.id,
            "frage": offen,
            "form": "feynman",
            "text": "Warum wird der Strahl gebrochen?",
        }));
        schreib(serde_json::json!({
            "art": "wb_frage_bewertet",
            "brett": brett.id,
            "frage": offen,
            "urteil": "nachfrage",
        }));
        assert_eq!(
            zustand_fuer_brett(&vault, Some(&brett.id), "", 0).fehlversuche_in_folge,
            2
        );
        schreib(serde_json::json!({
            "art": "wb_frage_bewertet",
            "brett": brett.id,
            "frage": offen,
            "urteil": "korrigiert",
        }));
        assert_eq!(
            zustand_fuer_brett(&vault, Some(&brett.id), "", 0).fehlversuche_in_folge,
            3
        );
        schreib(serde_json::json!({
            "art": "wb_frage_bewertet",
            "brett": brett.id,
            "frage": offen,
            "urteil": "allein",
        }));
        assert_eq!(
            zustand_fuer_brett(&vault, Some(&brett.id), "", 0).fehlversuche_in_folge,
            0
        );
    }

    #[test]
    fn phase_0_loads_kapitel_graph_prerequisites_and_post_session_errors() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("v")).unwrap();
        vault.set_device("pc").unwrap();
        let drive = dir.path().join("uni");
        std::fs::create_dir_all(drive.join("EDyn")).unwrap();
        std::fs::write(
            drive.join("EDyn/Skript.pdf"),
            crate::testvault::pdf("EDyn", 10),
        )
        .unwrap();
        let dv = crate::dateien::einrichten(&vault, &drive).unwrap().id;
        crate::dateien::einlesen(&vault, dv).unwrap();
        crate::pdf::ordner_hinzufuegen(&vault, &drive).unwrap();
        let haupt = crate::dateien::dateien(&vault, dv)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "EDyn/Skript.pdf")
            .unwrap()
            .kennung;
        crate::cortex::einrichten(
            &vault,
            dv,
            "EDyn",
            crate::cortex::Angaben {
                hauptskriptum: Some(haupt),
                ..crate::cortex::Angaben::default()
            },
        )
        .unwrap();
        crate::pdftext::ablegen(
            &vault,
            "EDyn/Skript.pdf",
            &[crate::quelltext::SeitenText {
                seite: 1,
                text: "Elektrodynamik".into(),
            }],
        )
        .unwrap();
        let auf = crate::skript_cache::auftrag(&vault, "EDyn/Skript.pdf").unwrap();
        crate::skript_cache::annehmen(
            &vault,
            &auf,
            &serde_json::json!({
                "notations_delta": [],
                "toc": [
                    {"titel": "1 Vektoranalysis", "ebene": 1, "seite": 1},
                    {"titel": "2 Elektrostatik", "ebene": 1, "seite": 2},
                    {"titel": "3 Magnetostatik", "ebene": 1, "seite": 3},
                    {"titel": "4 Induktion", "ebene": 1, "seite": 4},
                    {"titel": "5 Maxwell", "ebene": 1, "seite": 5},
                    {"titel": "6 Wellen", "ebene": 1, "seite": 6},
                    {"titel": "7 Wellenleiter", "ebene": 1, "seite": 7},
                    {"titel": "8 Strahlung", "ebene": 1, "seite": 8},
                ],
            }),
        )
        .unwrap();
        crate::kapitel_graph::aus_skript_cache(&vault, "EDyn/Skript.pdf")
            .unwrap()
            .unwrap();

        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-21T10:00:00+01:00").unwrap();
        let brett = bretter::whiteboards::anlegen_frei(&vault, "Strahlung", None, jetzt).unwrap();
        bretter::whiteboards::einsortieren(&vault, &brett.id, "EDyn").unwrap();
        let s_auf =
            crate::sitzung_steckbrief::auftrag(&vault, Some("EDyn"), &brett.id, jetzt).unwrap();
        crate::sitzung_steckbrief::annehmen(
            &vault,
            &s_auf,
            &serde_json::json!({
                "staerken": ["Divergenz sicher"],
                "luecken": ["Gauss-Flaeche waehlen"],
                "fehler": ["Vorzeichen im Potential vergessen"],
            }),
        )
        .unwrap();

        let d = zustand_fuer_brett(&vault, Some(&brett.id), "Strahlung", 0);
        // Nearest direct predecessors (7, 6, 5, 4) come first, not the oldest chapters (1..4).
        assert!(
            d.steckbrief
                .contains("Voraussetzungen: 7 Wellenleiter, 6 Wellen, 5 Maxwell, 4 Induktion"),
            "{}",
            d.steckbrief
        );
        assert!(
            !d.steckbrief.contains("1 Vektoranalysis"),
            "{}",
            d.steckbrief
        );
        assert!(
            d.steckbrief.contains("Vorzeichen im Potential vergessen"),
            "{}",
            d.steckbrief
        );
        assert!(
            !d.steckbrief.contains('{') && !d.steckbrief.contains('"'),
            "{}",
            d.steckbrief
        );
    }

    #[test]
    fn blockade_signal_detects_explicit_stall_and_ignores_normal_turns() {
        assert!(ist_blockade_signal(
            "Ich komm nicht weiter bei dem Integral."
        ));
        assert!(ist_blockade_signal("Keine Ahnung, was hier passiert."));
        assert!(ist_blockade_signal("Ich hänge fest an Schritt 2!"));
        assert!(ist_blockade_signal("Stehe völlig auf dem Schlauch."));
        assert!(!ist_blockade_signal(
            "Was bedeutet der Impuls physikalisch?"
        ));
        assert!(!ist_blockade_signal(
            "Ich glaube die Kraft zeigt nach unten."
        ));
        assert!(!ist_blockade_signal("Sag mir bitte einfach die Formel."));
    }

    #[test]
    fn explicit_formula_request_unlocks_gate_and_unasked_formulas_stay_locked() {
        const ANTWORT: &str = "Es gilt $E_n = \\hbar\\omega(n+\\tfrac12)$. Was folgt für $n=0$?";
        let zug = |frage: &str| {
            let mut s = DidaktikState::neu("Quantenoptik", &novice_profil());
            s.schritt(&ZugEreignis::default());
            s.pruefe_formelwunsch(frage);
            s
        };
        let hilfe = zug("Hallo").max_help_rung;
        for frage in [
            "Erkläre mir knapp den Unterschied zwischen Fock-Zustand |n> und Vakuum |0> mit der Energieformel.",
            "Fock-Zustand und Vakuum, mit der Energieformel",
            "Welche Formel gilt für die Brechung?",
            "Formel für die Schwingungsdauer",
            "Wie lautet die Linsenformel?",
            "Sag mir bitte einfach die Formel.",
            "Ich habe die Formel vergessen, wie lautet sie?",
            "Welche Formeln brauche ich für diese Aufgabe?",
            "Ich weiß nicht, welche Formel gilt.",
            "Ich komme nicht weiter, zeig mir bitte die Formel.",
            "Was ist die Formel für die Energie?",
            "Kannst du mir die Formel für die Energie geben?",
            "Zeig mir die Formel ohne Herleitung.",
            "Ich habe die Formel vergessen, ich komme nicht weiter, zeig sie mir!",
            "Ich komme nicht weiter, welche Formel brauche ich?",
            "Ich kann das nicht, zeig mir bitte die Formel.",
            "Formel für die Energie eines Photons",
        ] {
            let s = zug(frage);
            assert_eq!(s.formel_gate, FormelGate::Unlocked, "{frage}");
            assert_eq!(s.max_help_rung, hilfe, "{frage}");
            assert!(pruefe_ausgabe(ANTWORT, &s).ist_sauber(), "{frage}");
            let regie = s.system_regie();
            assert!(regie.contains("Formel-Gate: freigegeben"), "{regie}");
            assert!(regie.contains("in KaTeX"), "{regie}");
        }
        for frage in [
            "Hilf mir bei Aufgabe 3: Wie lange schwingt das Pendel?",
            "Erkläre mir den Fock-Zustand ohne Formel.",
            "Bitte noch keine Formeln!",
            "Verrate mir die Formel nicht.",
            "Ich will die Formel für die Schwingungsdauer selbst finden.",
            "Hilf mir, die Formel für die Schwingungsdauer herzuleiten.",
            "Erkläre mir, wie ich die Formel für die Energie herleite.",
            "Ich habe die Formel für die Energie eingesetzt, bitte prüfe das.",
            "Ich habe die Formel für die Energie benutzt, was ist falsch?",
            "Was habe ich bei der Formel für die Energie falsch gemacht?",
            "Hängt die Formel von der Masse ab?",
            "Stimmt es, dass die Formel von der Masse abhängt?",
            "In der Formel für die Energie steckt die Frequenz, oder?",
            "Schreib mir die Formel für die Kraft nicht auf.",
            "Ich möchte nicht, dass du mir die Formel verrätst.",
            "Sag mir bitte nicht, welche Formel gilt.",
            "Verrate mir die Formel auf keinen Fall.",
            "Ich habe mit der Formel für die Energie 3 J erhalten.",
            "Stimmt meine Formel für die Energie?",
            "Wie kann ich das umformulieren?",
            "Ich habe die Formel vergessen, aber zeig sie mir nicht!",
            "Ich habe die Formel vergessen, bitte sag sie mir noch nicht.",
            "Zeig sie mir nicht, ich habe die Formel vergessen.",
            "Formel für die Energie habe ich eingesetzt.",
            "Formel für die Energie, die habe ich eingesetzt.",
            "Formel für die Kraft hängt von der Masse ab.",
            "Formel von gestern ist falsch.",
            "Sag mir nicht, mit welcher Formel man das rechnet.",
            "Sag mir bitte nicht, in welcher Formel das steckt.",
            "Ich habe nicht gefragt, welche Formel gilt.",
            "Erkläre mir die Herleitung der Formel für die Energie.",
            "Es gibt zwei Formeln für die Leistung.",
            "Die Formel für die Energie gibt 5 J.",
            "Bitte prüfe meine Rechnung mit der Energieformel.",
            "Erkläre mir meinen Fehler in der Formel für die Energie.",
            "Erkläre es mir ohne diese ganze abstrakte Formel.",
            "Mein Ansatz mit der Energieformel.",
            "Verrate mir niemals die Formel!",
            "Nenne mir nie die Formel für die Energie.",
            "Formel für die Energie eingesetzt.",
            "Formel für die Energie benutzt.",
            "Formel für die Energie verwendet.",
        ] {
            let s = zug(frage);
            assert_eq!(s.formel_gate, FormelGate::Locked, "{frage}");
            assert!(
                !pruefe_ausgabe(ANTWORT, &s).gefundene_formeln.is_empty(),
                "{frage}"
            );
            assert!(!s.system_regie().contains("in KaTeX"), "{frage}");
        }
        let mut s = zug("Was ist die Formel für die Energie?");
        assert!(s.formel_erfragt);
        s.schritt(&ZugEreignis::default());
        assert!(!s.formel_erfragt);
    }

    #[test]
    fn progress_over_purity_activates_on_error_streak_or_blockade_never_on_normal_turn() {
        let mut s = DidaktikState::neu("Mechanik", &novice_profil());
        s.schritt(&ZugEreignis::default());
        assert!(!s.fortschritt_vor_dogma_aktiv());
        let regie_normal = s.system_regie();
        assert!(
            !regie_normal.contains("Fortschritt vor Dogma aktiv"),
            "{regie_normal}"
        );
        // Dynamic Intent & Tone is always anchored cleanly in system_regie.
        assert!(regie_normal.contains("Ziel & Stimmung"), "{regie_normal}");
        assert!(regie_normal.contains("Überblick"), "{regie_normal}");
        assert!(regie_normal.contains("Herleiten"), "{regie_normal}");
        assert!(regie_normal.contains("Fehler-Diagnose"), "{regie_normal}");
        assert!(
            regie_normal.contains("ohne Modus-Wechsel"),
            "{regie_normal}"
        );

        // One failed attempt is not yet enough.
        s.schritt(&ZugEreignis {
            fehlversuch: true,
            ..Default::default()
        });
        assert!(!s.fortschritt_vor_dogma_aktiv());

        // Two consecutive failed attempts activate Progress-over-Purity without spoiling full solutions.
        s.schritt(&ZugEreignis {
            fehlversuch: true,
            ..Default::default()
        });
        assert!(s.fortschritt_vor_dogma_aktiv());
        let regie_fehler = s.system_regie();
        assert!(
            regie_fehler.contains("Fortschritt vor Dogma aktiv"),
            "{regie_fehler}"
        );
        assert!(
            regie_fehler.contains("ohne Komplett-Lösungsspoiler"),
            "{regie_fehler}"
        );

        // A successful turn resets the error streak and clears Progress-over-Purity.
        s.schritt(&ZugEreignis {
            erfolg: true,
            ..Default::default()
        });
        assert!(!s.fortschritt_vor_dogma_aktiv());

        // Explicit frustration/blockade in the latest turn activates Progress-over-Purity
        // without bypassing max_help_rung or formel_gate.
        let gate_vorher = s.formel_gate;
        let hilfe_vorher = s.max_help_rung;
        s.pruefe_verlauf_blockade(["Was ist Energie?", "Ich komm nicht weiter, hänge fest."]);
        assert!(s.fortschritt_vor_dogma_aktiv());
        assert_eq!(s.formel_gate, gate_vorher);
        assert_eq!(s.max_help_rung, hilfe_vorher);
        assert!(s.system_regie().contains("Fortschritt vor Dogma aktiv"));

        // Two consecutive softer uncertainty turns activate it; a normal follow-up clears it.
        s.pruefe_verlauf_blockade(["weiß nicht"]);
        assert!(!s.fortschritt_vor_dogma_aktiv());
        s.pruefe_verlauf_blockade(["weiß nicht", "bin unsicher, keine Idee"]);
        assert!(s.fortschritt_vor_dogma_aktiv());
        s.pruefe_verlauf_blockade([
            "weiß nicht",
            "bin unsicher, keine Idee",
            "Okay, dann ist die potentielle Energie am höchsten Punkt maximal.",
        ]);
        assert!(!s.fortschritt_vor_dogma_aktiv());
    }

    #[test]
    fn bf_t08_meta_closing_pseudofragen_are_stripped_and_flagged() {
        let mut state = DidaktikState::neu("Energie", &novice_profil());
        state.schritt(&ZugEreignis::default());

        for pseudo in [
            "Sollen wir weitermachen?",
            "Passt das so?",
            "Passt das?",
            "Passt das für dich?",
            "Bereit für den nächsten Schritt?",
            "Wollen wir weitergehen?",
            "Wollen wir weitermachen?",
            "Weiter?",
            "Klingt das gut?",
            "Kann ich dir noch helfen?",
            "Shall we continue?",
            "Ready to move on?",
            "Sounds good?",
        ] {
            let eingabe = format!("Energie bleibt erhalten. {pseudo}");
            let bericht = pruefe_ausgabe(&eingabe, &state);
            assert_eq!(
                bericht.bereinigter_text, "Energie bleibt erhalten.",
                "{pseudo}"
            );
            assert_eq!(bericht.entfernte_pseudofragen, vec![pseudo], "{pseudo}");
            assert!(
                bericht
                    .befunde
                    .iter()
                    .any(|b| matches!(b, GuardrailBefund::PseudofrageGefunden { .. })),
                "PseudofrageGefunden fehlt für {pseudo}: {:?}",
                bericht.befunde
            );
            assert!(
                bericht.befunde.contains(&GuardrailBefund::FrageFehlt),
                "FrageFehlt fehlt für {pseudo}: {:?}",
                bericht.befunde
            );
        }
    }

    #[test]
    fn bf_t08_genuine_question_containing_weiter_stays_untouched() {
        let mut state = DidaktikState::neu("Optik", &novice_profil());
        state.schritt(&ZugEreignis::default());

        for echt in [
            "Wie geht die Welle weiter, wenn der Spalt enger wird?",
            "Passt das Bild zur Formel?",
        ] {
            let bericht = pruefe_ausgabe(echt, &state);
            assert!(bericht.ist_sauber(), "{echt}: {:?}", bericht.befunde);
            assert_eq!(bericht.bereinigter_text, echt);
            assert!(bericht.entfernte_pseudofragen.is_empty());
        }
    }

    #[test]
    fn bf_t08_frage_auf_brett_prevents_false_frage_fehlt() {
        let mut state = DidaktikState::neu("Mechanik", &novice_profil());
        state.schritt(&ZugEreignis::default());
        state.frage_auf_brett = true;

        let verweis = "Schau auf Feld B und die Frage-Kachel rechts.";
        let bericht = pruefe_ausgabe(verweis, &state);
        assert!(bericht.ist_sauber(), "{:?}", bericht.befunde);

        state.schritt(&ZugEreignis::default());
        assert!(!state.frage_auf_brett);
        let ohne_kachel = pruefe_ausgabe(verweis, &state);
        assert!(ohne_kachel.befunde.contains(&GuardrailBefund::FrageFehlt));
    }

    #[test]
    fn bf_t08_prompts_resolve_contradictions_and_drop_locked_formula_example() {
        let wb = crate::skills::WHITEBOARD;
        assert!(
            !wb.contains("Dort gelten andere Regeln als"),
            "whiteboard.md darf 1-Frage-Regel und Er-denkt-zuerst nicht pauschal aufheben"
        );
        assert!(wb.contains("„Er denkt zuerst“ und Formel-Gate bleiben Standard"));
        assert!(wb.contains("Mit Frage-Kachel"));
        assert!(wb.contains("sonst 1 kurze Fachfrage im Chat"));
        assert!(
            !wb.to_lowercase().contains("passt das?"),
            "whiteboard.md darf nicht mehr zu 'Passt das?' ermuntern"
        );

        let gs = crate::skills::GRUNDSATZ;
        assert!(
            !gs.contains("$e^{ikr}$"),
            "grundsatz.md darf kein gegen FormelGate::Locked verstossendes Beispiel enthalten"
        );
        assert!(gs.contains("bei gesperrtem Formel-Gate nur einzelne Symbole"));
        assert!(finde_formelbloecke("Einzelne Symbole wie $E$ oder $m$ sind erlaubt.").is_empty());
    }

    #[test]
    fn did_01_single_turn_blockade_signals_activate_fortschritt_vor_dogma_immediately() {
        for satz in [
            "Versteh ich nicht",
            "Verstehe ich nicht.",
            "Das versteh' ich nicht!",
            "Kapier ich nicht",
            "Blick ich nicht",
        ] {
            assert!(ist_blockade_signal(satz), "expected blockade for {satz:?}");
            let mut s = DidaktikState::neu("Optik", &novice_profil());
            s.schritt(&ZugEreignis::default());
            let gate_vorher = s.formel_gate;
            let hilfe_vorher = s.max_help_rung;
            s.pruefe_verlauf_blockade([satz]);
            assert!(
                s.fortschritt_vor_dogma_aktiv(),
                "expected 1-turn fortschritt_vor_dogma for {satz:?}"
            );
            assert_eq!(s.formel_gate, gate_vorher);
            assert_eq!(s.max_help_rung, hilfe_vorher);
            let regie = s.system_regie();
            assert!(regie.contains("konkrete Analogie"), "{regie}");
            assert!(regie.contains("Mikroschritt"), "{regie}");
        }
    }

    #[test]
    fn did_01_zwischenfrage_seitenast_skips_forced_question_keeps_notation_and_names_return_step() {
        let mut s = DidaktikState::neu("Optik", &novice_profil());
        s.schritt(&ZugEreignis::default()); // Phase 1, FormelGate::Locked
        let anker = bretter::plan::SeitenastKontext {
            plan_id: "plan-1".into(),
            titel: "Brechung".into(),
            schritt_nr: 2,
            gesamt: 4,
            abschnitt_punkt: Some(1),
            drehbuch_zeile: None,
            prof_notation_behalten: true,
        };
        s.setze_zwischenfrage_seitenast(Some(&anker));
        assert!(s.ist_zwischenfrage_seitenast());

        // No forced check question (no false FrageFehlt) and already-shown notation stays quotable.
        let antwort = "In der gezeigten Gleichung $n_1 \\sin \\alpha = n_2 \\sin \\beta$ steht $n_1$ für den Brechungsindex des ersten Mediums.";
        let bericht = pruefe_ausgabe(antwort, &s);
        assert!(bericht.ist_sauber(), "{:?}", bericht.befunde);

        let regie = s.system_regie();
        assert!(regie.contains("Zwischenfrage-Seitenast aktiv"), "{regie}");
        assert!(regie.contains("ohne erzwungene Kontrollfrage"), "{regie}");
        assert!(
            regie.contains("Bereits gezeigte Begriffe und Notationen bleiben zitierbar"),
            "{regie}"
        );
        assert!(
            regie.contains("Rücksprung zu Schritt 2/4 (Brechung) ohne Plan-Fortschritt"),
            "{regie}"
        );

        // Next lesson step resets RegieModus back to Standard.
        s.schritt(&ZugEreignis::default());
        assert!(!s.ist_zwischenfrage_seitenast());
        assert!(pruefe_ausgabe("Eine kurze Erklärung ohne Frage.", &s)
            .befunde
            .contains(&GuardrailBefund::FrageFehlt));
    }

    #[test]
    fn did_01_spoiler_gefahr_catches_leaked_result_and_full_derivation_when_locked() {
        let mut s = DidaktikState::neu("Mechanik", &novice_profil());
        s.schritt(&ZugEreignis::default());
        s.formel_gate = FormelGate::Unlocked;
        s.gesperrtes_endergebnis = Some("42 m/s".into());

        // System regie warns about locked exercise without leaking the actual final result.
        let regie = s.system_regie();
        assert!(regie.contains("Übungslösung gesperrt"), "{regie}");
        assert!(!regie.contains("42 m/s"), "{regie}");

        // Final result leak (whitespace/case insensitive) triggers SpoilerGefahr.
        let leak = pruefe_ausgabe(
            "Damit bekommst du am Ende 42M/S. Passt das zur Richtung?",
            &s,
        );
        assert!(
            leak.befunde.contains(&GuardrailBefund::SpoilerGefahr {
                grund: "Endergebnis verraten".into(),
            }),
            "{:?}",
            leak.befunde
        );
        assert!(leak.hat_nachbesserung());
        assert!(leak
            .nachbesserung_hinweis()
            .unwrap()
            .contains("Endergebnis verraten"));
        assert!(leak
            .warnungen()
            .iter()
            .any(|w| w.contains("Spoiler-Gefahr")));

        // >= 3 equation steps triggers SpoilerGefahr even without concrete final result string.
        s.gesperrtes_endergebnis = Some(String::new());
        let herleitung = pruefe_ausgabe(
            "Es gilt v = a*t, also v = 2*5 = 10. Welche Einheit hat v?",
            &s,
        );
        assert!(
            herleitung
                .befunde
                .contains(&GuardrailBefund::SpoilerGefahr {
                    grund: "kompletter Rechenweg verraten".into(),
                }),
            "{:?}",
            herleitung.befunde
        );

        // < 3 equation steps and no final result leak is clean.
        let hinweis = pruefe_ausgabe(
            "Starte mit $F = m a$. Welche Größe kennst du schon aus der Aufgabe?",
            &s,
        );
        assert!(hinweis.ist_sauber(), "{:?}", hinweis.befunde);

        // Unlocked / non-exercise state (`None`) never fires SpoilerGefahr.
        s.gesperrtes_endergebnis = None;
        let frei = pruefe_ausgabe(
            "Es gilt v = a*t, also v = 2*5 = 10 und 42 m/s. Welche Einheit hat v?",
            &s,
        );
        assert!(frei.ist_sauber(), "{:?}", frei.befunde);
    }

    #[test]
    fn bf_t25_no_blind_turn4_unlock_requires_qualitative_pass_or_h5() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-01T12:00:00+01:00").unwrap();
        let brett = bretter::whiteboards::anlegen_frei(&vault, "Mechanik", None, jetzt).unwrap();
        let schreib = |obj: serde_json::Value| {
            bretter::protokoll::schreibe(&vault, obj.as_object().unwrap().clone(), jetzt).unwrap();
        };

        // 1 wrong answer (< H5) + turn 4 -> FormelGate stays Locked.
        let f1 = crate::Id::new().to_string();
        schreib(serde_json::json!({
            "art": "wb_frage",
            "brett": brett.id,
            "frage": f1,
            "text": "Was passiert?",
            "optionen": [{"text": "falsch"}, {"text": "richtig"}],
            "richtig": [1],
        }));
        schreib(serde_json::json!({
            "art": "wb_frage_beantwortet",
            "brett": brett.id,
            "frage": f1,
            "gewaehlt": 0,
        }));
        let mit_fehler = zustand_fuer_brett(&vault, Some(&brett.id), "Mechanik", 3);
        assert_eq!(mit_fehler.fehlversuche_in_folge, 1);
        assert!(mit_fehler.max_help_rung < HilfeStufe::H5);
        assert_eq!(mit_fehler.formel_gate, FormelGate::Locked);
        assert_eq!(mit_fehler.phase, Phase::Intuition);

        // Even with a structured lesson plan, active error streak (< H5) must not blindly unlock.
        let plan_id = crate::Id::new().to_string();
        schreib(serde_json::json!({
            "art": "wb_plan",
            "brett": brett.id,
            "plan": plan_id,
            "ablauf": "lektion",
            "schritte": [
                {"titel": "Einstieg"},
                {"titel": "Intuition"},
                {"titel": "Formalisierung"},
                {"titel": "Transfer"}
            ],
        }));
        schreib(serde_json::json!({
            "art": "wb_schritt",
            "brett": brett.id,
            "plan": plan_id,
            "schritt": 2,
        }));
        let plan_mit_fehler = zustand_fuer_brett(&vault, Some(&brett.id), "Mechanik", 3);
        assert_eq!(plan_mit_fehler.formel_gate, FormelGate::Locked);

        // Passing a qualitative check (`wb_frage_bewertet: allein`) resets streak and unlocks.
        let offen = crate::Id::new().to_string();
        schreib(serde_json::json!({
            "art": "wb_frage_offen",
            "brett": brett.id,
            "frage": offen,
            "form": "feynman",
            "text": "Wie hängen Kraft und Beschleunigung qualitativ zusammen?",
        }));
        schreib(serde_json::json!({
            "art": "wb_frage_bewertet",
            "brett": brett.id,
            "frage": offen,
            "urteil": "allein",
        }));
        let bestanden = zustand_fuer_brett(&vault, Some(&brett.id), "Mechanik", 3);
        assert_eq!(bestanden.fehlversuche_in_folge, 0);
        assert_eq!(bestanden.formel_gate, FormelGate::Unlocked);
        assert_eq!(bestanden.phase, Phase::Plausibilitaet);
    }

    #[test]
    fn bf_t25_pruefe_ausgabe_flags_blocked_analogies_with_revision_required() {
        let mut s = DidaktikState::neu("Thermodynamik", &novice_profil());
        s.schritt(&ZugEreignis::default()); // Phase 1

        let entropie = pruefe_ausgabe(
            "Entropie ist wie ein unordentliches Kinderzimmer. Was passiert beim Aufräumen?",
            &s,
        );
        assert!(
            entropie
                .befunde
                .iter()
                .any(|b| matches!(b, GuardrailBefund::BlockierteAnalogie { .. })),
            "{:?}",
            entropie.befunde
        );
        assert!(entropie.hat_nachbesserung());
        assert!(entropie
            .nachbesserung_hinweis()
            .unwrap()
            .contains("irreführende Analogie"));
        assert!(entropie
            .warnungen()
            .iter()
            .any(|w| w.contains("Blockierte Analogie")));

        // Also catches analogy when the concept only lives in `state.thema`.
        let mut art_state = DidaktikState::neu("Allgemeine Relativitätstheorie", &novice_profil());
        art_state.schritt(&ZugEreignis::default());
        let gummituch = pruefe_ausgabe(
            "Stell dir ein Gummituch mit einer schweren Kugel vor. Wohin rollt eine Murmel?",
            &art_state,
        );
        assert!(
            gummituch
                .befunde
                .iter()
                .any(|b| matches!(b, GuardrailBefund::BlockierteAnalogie { .. })),
            "{:?}",
            gummituch.befunde
        );

        // Clean physical explanation stays clean.
        let sauber = pruefe_ausgabe(
            "Entropie zählt die erreichbaren Mikrozustände eines Systems. Wie ändert sich ihre Zahl bei freier Expansion?",
            &s,
        );
        assert!(sauber.ist_sauber(), "{:?}", sauber.befunde);
    }

    #[test]
    fn bf_t25_profil_fuer_cortex_reads_real_mastery_band_and_vortest_quote() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();

        let fach_id = crate::anlegen::fach_anlegen(&vault, "Thermodynamik", false).unwrap();
        let thema_id = crate::Id::new();
        let knoten_id = crate::Id::new();
        let themen_dir = vault.path(&format!("faecher/{fach_id}-thermodynamik/themen"));
        std::fs::create_dir_all(&themen_dir).unwrap();
        std::fs::write(
            themen_dir.join(format!("{thema_id}-entropie.md")),
            format!(
                "---\nid: {thema_id}\ntyp: thema\nschema: 1\ntitel: Entropie\nfach: {fach_id}\n---\n"
            ),
        )
        .unwrap();
        std::fs::create_dir_all(vault.path("knoten")).unwrap();
        std::fs::write(
            vault.path(&format!("knoten/{knoten_id}.md")),
            format!(
                "---\nid: {knoten_id}\ntyp: knoten\nschema: 1\ntitel: Mikrozustände\nart: begriff\nthemen: [{thema_id}]\n---\n"
            ),
        )
        .unwrap();

        // No evidence yet -> Novice.
        let neu = profil_fuer_cortex(&vault, Some("Thermodynamik"), "Entropie");
        assert_eq!(neu.mastery_band(), MasteryBand::Novice);

        let heute = chrono::Local::now().fixed_offset();
        let fortschritt_log = |tage_zurueck: i64, stufe: &str| {
            let t = (heute - chrono::Duration::days(tage_zurueck)).to_rfc3339();
            let ev = serde_json::json!({
                "art": "stufe",
                "objekt": knoten_id.to_string(),
                "stufe": stufe,
                "grund": "test",
                "t": t,
            });
            crate::log::append(
                &vault.path("fortschritt"),
                "pc",
                ev.as_object().unwrap().clone(),
            )
            .unwrap();
        };

        // Intermediate pretest (`unsicher` -> 0.5) + Stage H over 2 days -> Intermediate.
        crate::fortschritt::melde_einstufung(
            &vault,
            &knoten_id.to_string(),
            &thema_id.to_string(),
            "unsicher",
            true,
        )
        .unwrap();
        fortschritt_log(2, "H");
        fortschritt_log(1, "H");
        let mittel = profil_fuer_cortex(&vault, Some("Thermodynamik"), "Entropie");
        assert_eq!(mittel.vortest_quote, Some(0.5));
        assert!(mittel.cortex_beherrschung.is_some());
        assert_eq!(mittel.mastery_band(), MasteryBand::Intermediate);

        // Mastery >= 0.75 (`gekonnt` + `Stufe::A` over several days) -> Advanced & phase compression.
        crate::fortschritt::melde_einstufung(
            &vault,
            &knoten_id.to_string(),
            &thema_id.to_string(),
            "gekonnt",
            true,
        )
        .unwrap();
        for tag in [6, 5, 4, 3, 2, 1, 0] {
            fortschritt_log(tag, "A");
        }
        let hoch = profil_fuer_cortex(&vault, Some("Thermodynamik"), "Entropie");
        assert_eq!(hoch.vortest_quote, Some(1.0));
        assert!(
            hoch.cortex_beherrschung
                .is_some_and(|c| c >= MASTERY_ADVANCED_AB),
            "{:?}",
            hoch.cortex_beherrschung
        );
        assert_eq!(hoch.mastery_band(), MasteryBand::Advanced);
        let state = DidaktikState::neu("Entropie", &hoch);
        assert!(state.darf_phasen_komprimieren());
    }
}
