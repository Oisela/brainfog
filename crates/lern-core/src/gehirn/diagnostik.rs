//! Misconception-tag diagnostics and lightweight deterministic Elo for Slip/Guess vs.
//! understanding-gap separation (`#2352`).
//!
//! Nothing here is stored (FORMAT.md, rule 7): all Elo ratings (`theta_knoten`, `d_aufgabe`),
//! misconception counts and `Hakt::Fluechtigkeit` vs. `Hakt::Verstaendnis` classifications are
//! recomputed deterministically from the append-only session logs (`sitzungen/`).

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::Result;
use crate::log::Event;
use crate::steuerung::Hakt;
use crate::zuruecksetzen::{self, Sicht};
use crate::{Id, Vault};

/// Starting Elo rating for both node competence (`theta_knoten`) and task difficulty (`d_aufgabe`).
pub const ELO_START: f64 = 1000.0;
/// Lower bound for Elo ratings so extreme streaks stay bounded.
pub const ELO_MIN: f64 = 200.0;
/// Upper bound for Elo ratings so extreme streaks stay bounded.
pub const ELO_MAX: f64 = 1800.0;
/// Logistic scale `s` in `P(richtig) = 1 / (1 + exp(-(theta - d) / s))`.
pub const ELO_SKALA: f64 = 150.0;
/// Step size `K` for node competence updates (tuned for N=1 responsiveness).
pub const ELO_K_KNOTEN: f64 = 40.0;
/// Step size `K` for task difficulty updates.
pub const ELO_K_AUFGABE: f64 = 24.0;
/// Expected success probability from which an isolated slip-typical error counts as a Slip.
pub const SLIP_SCHWELLE: f64 = 0.75;
/// Expected success probability up to which an unexpected hit is flagged as a Guess.
pub const GUESS_SCHWELLE: f64 = 0.25;
/// Maximum character length for an optional wrong-line note in the append-only log.
pub const MAX_FEHLKONZEPT_ZEILE: usize = 200;

/// Domain taxonomy for physics/math misconception tags logged on wrong steps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FehlkonzeptTag {
    Vorzeichen,
    Einheit,
    UnzulaessigeNaeherung,
    Bezugssystem,
    Faktor,
    Grenzen,
    Konzept,
}

impl FehlkonzeptTag {
    /// All taxonomy variants in canonical order.
    pub const ALLE: &'static [FehlkonzeptTag] = &[
        FehlkonzeptTag::Vorzeichen,
        FehlkonzeptTag::Einheit,
        FehlkonzeptTag::UnzulaessigeNaeherung,
        FehlkonzeptTag::Bezugssystem,
        FehlkonzeptTag::Faktor,
        FehlkonzeptTag::Grenzen,
        FehlkonzeptTag::Konzept,
    ];

    /// Canonical `snake_case` wire names as stored in the append-only log.
    pub const NAMEN: &'static [&'static str] = &[
        "vorzeichen",
        "einheit",
        "unzulaessige_naeherung",
        "bezugssystem",
        "faktor",
        "grenzen",
        "konzept",
    ];

    /// Wire name (`snake_case`).
    pub fn as_str(self) -> &'static str {
        match self {
            FehlkonzeptTag::Vorzeichen => "vorzeichen",
            FehlkonzeptTag::Einheit => "einheit",
            FehlkonzeptTag::UnzulaessigeNaeherung => "unzulaessige_naeherung",
            FehlkonzeptTag::Bezugssystem => "bezugssystem",
            FehlkonzeptTag::Faktor => "faktor",
            FehlkonzeptTag::Grenzen => "grenzen",
            FehlkonzeptTag::Konzept => "konzept",
        }
    }

    /// Human-readable German display label for the tutor and Cortex.
    pub fn anzeige(self) -> &'static str {
        match self {
            FehlkonzeptTag::Vorzeichen => "Vorzeichen",
            FehlkonzeptTag::Einheit => "Einheit",
            FehlkonzeptTag::UnzulaessigeNaeherung => "Unzulässige Näherung",
            FehlkonzeptTag::Bezugssystem => "Bezugssystem",
            FehlkonzeptTag::Faktor => "Faktor",
            FehlkonzeptTag::Grenzen => "Grenzen",
            FehlkonzeptTag::Konzept => "Konzept",
        }
    }

    /// Whether an isolated occurrence at high expected competence can be a Slip (`Fluechtigkeit`)
    /// rather than a conceptual gap (`Verstaendnis`).
    pub fn ist_fluechtigkeit_typisch(self) -> bool {
        matches!(
            self,
            FehlkonzeptTag::Vorzeichen | FehlkonzeptTag::Faktor | FehlkonzeptTag::Einheit
        )
    }
}

impl fmt::Display for FehlkonzeptTag {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for FehlkonzeptTag {
    type Err = ();

    fn from_str(s: &str) -> std::result::Result<Self, Self::Err> {
        match s.trim() {
            "vorzeichen" => Ok(FehlkonzeptTag::Vorzeichen),
            "einheit" => Ok(FehlkonzeptTag::Einheit),
            "unzulaessige_naeherung" => Ok(FehlkonzeptTag::UnzulaessigeNaeherung),
            "bezugssystem" => Ok(FehlkonzeptTag::Bezugssystem),
            "faktor" => Ok(FehlkonzeptTag::Faktor),
            "grenzen" => Ok(FehlkonzeptTag::Grenzen),
            "konzept" => Ok(FehlkonzeptTag::Konzept),
            _ => Err(()),
        }
    }
}

/// One misconception-tag entry as recorded on a wrong step in the append-only log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FehlkonzeptEintrag {
    pub knoten: Id,
    pub tag: FehlkonzeptTag,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zeile: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aufgabe: Option<String>,
}

/// One diagnostic observation extracted from the append-only log (or passed directly in tests).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Beobachtung {
    pub knoten: Id,
    pub aufgabe: String,
    pub richtig: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<FehlkonzeptTag>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zeile: Option<String>,
}

/// Aggregated count for one misconception tag, with the most recent short line note if any.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FehlkonzeptZaehlung {
    pub tag: FehlkonzeptTag,
    pub anzahl: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letzte_zeile: Option<String>,
}

/// Step-by-step Elo and Slip/Guess diagnostic result for one observation.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DiagnoseErgebnis {
    pub knoten: Id,
    pub aufgabe: String,
    pub richtig: bool,
    pub erwartet: f64,
    pub theta_vorher: f64,
    pub theta_nachher: f64,
    pub schwierigkeit_vorher: f64,
    pub schwierigkeit_nachher: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<FehlkonzeptTag>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zeile: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hakt: Option<Hakt>,
    pub ist_slip: bool,
    pub ist_geraten: bool,
}

/// Derived diagnostic state for a single knowledge node (never stored).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KnotenDiagnostik {
    pub knoten: Id,
    pub kompetenz: f64,
    pub beobachtungen: usize,
    pub slips: usize,
    pub geraten: usize,
    pub verstaendnis_fehler: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letztes_hakt: Option<Hakt>,
    /// Misconception tags counted at this node, sorted by count descending then tag ascending.
    pub fehlkonzepte: Vec<FehlkonzeptZaehlung>,
}

/// Complete derived diagnostic state across all nodes and tasks (never stored).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct DiagnostikStand {
    pub knoten: BTreeMap<Id, KnotenDiagnostik>,
    /// Task identifier -> derived Elo difficulty `d_aufgabe`.
    pub aufgaben: BTreeMap<String, f64>,
    pub verlauf: Vec<DiagnoseErgebnis>,
}

impl DiagnostikStand {
    /// Misconception counts for one node, sorted most frequent first.
    pub fn knoten_muster(&self, knoten: Id) -> &[FehlkonzeptZaehlung] {
        self.knoten
            .get(&knoten)
            .map_or(&[], |k| k.fehlkonzepte.as_slice())
    }

    /// Global misconception counts across all nodes, sorted most frequent first.
    pub fn gesamt_muster(&self) -> Vec<FehlkonzeptZaehlung> {
        let mut sammlung: BTreeMap<FehlkonzeptTag, (usize, Option<String>)> = BTreeMap::new();
        for e in &self.verlauf {
            if let Some(tag) = e.tag {
                let eintrag = sammlung.entry(tag).or_insert((0, None));
                eintrag.0 += 1;
                if let Some(z) = &e.zeile {
                    eintrag.1 = Some(z.clone());
                }
            }
        }
        sortiere_zaehlung(sammlung)
    }

    /// Derived `Hakt` classification for a node: understanding errors take precedence over slips.
    pub fn hakt_fuer(&self, knoten: Id) -> Option<Hakt> {
        let k = self.knoten.get(&knoten)?;
        if k.verstaendnis_fehler > 0 {
            Some(Hakt::Verstaendnis)
        } else if k.slips > 0 {
            Some(Hakt::Fluechtigkeit)
        } else {
            None
        }
    }
}

/// Logistic expected success probability `P(richtig) = 1 / (1 + exp(-(theta - d) / s))`.
/// NaN/Inf-safe and bounded strictly within `(0.0, 1.0)`.
pub fn erwartete_wahrscheinlichkeit(theta: f64, schwierigkeit: f64) -> f64 {
    if !theta.is_finite() || !schwierigkeit.is_finite() {
        return 0.5;
    }
    let z = ((theta - schwierigkeit) / ELO_SKALA).clamp(-40.0, 40.0);
    1.0 / (1.0 + (-z).exp())
}

fn bereinige_elo(wert: f64) -> f64 {
    if wert.is_finite() {
        wert.clamp(ELO_MIN, ELO_MAX)
    } else {
        ELO_START
    }
}

fn sortiere_zaehlung(
    sammlung: BTreeMap<FehlkonzeptTag, (usize, Option<String>)>,
) -> Vec<FehlkonzeptZaehlung> {
    let mut out: Vec<FehlkonzeptZaehlung> = sammlung
        .into_iter()
        .map(|(tag, (anzahl, letzte_zeile))| FehlkonzeptZaehlung {
            tag,
            anzahl,
            letzte_zeile,
        })
        .collect();
    out.sort_by(|a, b| b.anzahl.cmp(&a.anzahl).then_with(|| a.tag.cmp(&b.tag)));
    out
}

/// Classifies one observation before Elo is updated.
fn klassifiziere(
    erwartet: f64,
    richtig: bool,
    tag: Option<FehlkonzeptTag>,
    bisherige_tag_anzahl: usize,
) -> (Option<Hakt>, bool, bool) {
    if richtig {
        return (None, false, erwartet <= GUESS_SCHWELLE);
    }
    let wiederholt = tag.is_some() && bisherige_tag_anzahl >= 1;
    let konzept_tag = tag.is_some_and(|t| !t.ist_fluechtigkeit_typisch());
    if !wiederholt && !konzept_tag && erwartet >= SLIP_SCHWELLE {
        (Some(Hakt::Fluechtigkeit), true, false)
    } else {
        (Some(Hakt::Verstaendnis), false, false)
    }
}

/// Deterministically replays observations in order to compute node competence, task difficulty,
/// misconception counts, and Slip/Guess classifications.
pub fn aus_beobachtungen(beobachtungen: &[Beobachtung]) -> DiagnostikStand {
    let mut kompetenz: BTreeMap<Id, f64> = BTreeMap::new();
    let mut aufgaben: BTreeMap<String, f64> = BTreeMap::new();
    let mut zaehler: BTreeMap<Id, BTreeMap<FehlkonzeptTag, (usize, Option<String>)>> =
        BTreeMap::new();
    let mut stats: BTreeMap<Id, (usize, usize, usize, usize, Option<Hakt>)> = BTreeMap::new();
    let mut verlauf = Vec::with_capacity(beobachtungen.len());

    for b in beobachtungen {
        let theta_vorher = bereinige_elo(*kompetenz.get(&b.knoten).unwrap_or(&ELO_START));
        let d_vorher = bereinige_elo(*aufgaben.get(&b.aufgabe).unwrap_or(&ELO_START));
        let erwartet = erwartete_wahrscheinlichkeit(theta_vorher, d_vorher);

        let bisherige_tag_anzahl = b
            .tag
            .and_then(|t| zaehler.get(&b.knoten)?.get(&t).map(|(n, _)| *n))
            .unwrap_or(0);
        let (hakt, ist_slip, ist_geraten) =
            klassifiziere(erwartet, b.richtig, b.tag, bisherige_tag_anzahl);

        let ergebnis_wert = if b.richtig { 1.0 } else { 0.0 };
        let theta_nachher = bereinige_elo(theta_vorher + ELO_K_KNOTEN * (ergebnis_wert - erwartet));
        let d_nachher = bereinige_elo(d_vorher + ELO_K_AUFGABE * (erwartet - ergebnis_wert));

        kompetenz.insert(b.knoten, theta_nachher);
        aufgaben.insert(b.aufgabe.clone(), d_nachher);

        if let Some(tag) = b.tag {
            let knoten_tags = zaehler.entry(b.knoten).or_default();
            let eintrag = knoten_tags.entry(tag).or_insert((0, None));
            eintrag.0 += 1;
            if let Some(z) = &b.zeile {
                eintrag.1 = Some(z.clone());
            }
        }

        let st = stats.entry(b.knoten).or_insert((0, 0, 0, 0, None));
        st.0 += 1;
        if ist_slip {
            st.1 += 1;
        }
        if ist_geraten {
            st.2 += 1;
        }
        if hakt == Some(Hakt::Verstaendnis) {
            st.3 += 1;
        }
        if hakt.is_some() {
            st.4 = hakt;
        }

        verlauf.push(DiagnoseErgebnis {
            knoten: b.knoten,
            aufgabe: b.aufgabe.clone(),
            richtig: b.richtig,
            erwartet,
            theta_vorher,
            theta_nachher,
            schwierigkeit_vorher: d_vorher,
            schwierigkeit_nachher: d_nachher,
            tag: b.tag,
            zeile: b.zeile.clone(),
            hakt,
            ist_slip,
            ist_geraten,
        });
    }

    let mut knoten = BTreeMap::new();
    for (id, (beob, slips, geraten, verstaendnis_fehler, letztes_hakt)) in stats {
        let fehlkonzepte = zaehler
            .remove(&id)
            .map(sortiere_zaehlung)
            .unwrap_or_default();
        knoten.insert(
            id,
            KnotenDiagnostik {
                knoten: id,
                kompetenz: *kompetenz.get(&id).unwrap_or(&ELO_START),
                beobachtungen: beob,
                slips,
                geraten,
                verstaendnis_fehler,
                letztes_hakt,
                fehlkonzepte,
            },
        );
    }

    DiagnostikStand {
        knoten,
        aufgaben,
        verlauf,
    }
}

fn text<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

/// Extracts a valid `FehlkonzeptTag` from a log event (`fehlkonzept` field), if present.
pub fn fehlkonzept_tag_von(e: &Event) -> Option<FehlkonzeptTag> {
    text(e, "fehlkonzept")?.parse().ok()
}

fn tutor_beleg_zurueck(events: &[Event]) -> BTreeSet<&str> {
    events
        .iter()
        .filter(|e| text(e, "art") == Some("tutor_beleg_zurueck"))
        .filter_map(|e| text(e, "beleg"))
        .collect()
}

/// Extracts diagnostic observations from append-only session events (`tutor_beleg`),
/// ignoring any evidence withdrawn via `tutor_beleg_zurueck`.
pub fn beobachtungen_aus_events(events: &[Event]) -> Vec<Beobachtung> {
    let zurueck = tutor_beleg_zurueck(events);
    let mut out = Vec::new();
    for e in events {
        if text(e, "art") != Some("tutor_beleg") {
            continue;
        }
        if text(e, "id").is_some_and(|id| zurueck.contains(id)) {
            continue;
        }
        let ergebnis = match text(e, "ergebnis") {
            Some(v) => v,
            None => continue,
        };
        let richtig = match ergebnis {
            "richtig" => {
                // Only unassisted solves raise Elo competence; assisted solves are skipped.
                let hilfe_ohne = match e.get("hilfe") {
                    None | Some(Value::Null) => true,
                    Some(Value::Number(n)) => n.as_u64() == Some(0),
                    _ => false,
                };
                if !hilfe_ohne {
                    continue;
                }
                true
            }
            "teilweise" | "falsch" => false,
            _ => continue,
        };
        let Some(knoten_liste) = e.get("knoten").and_then(Value::as_array) else {
            continue;
        };
        let tag = (!richtig).then(|| fehlkonzept_tag_von(e)).flatten();
        let zeile = (!richtig)
            .then(|| {
                text(e, "fehlkonzept_zeile")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            })
            .flatten();
        let basis_aufgabe = text(e, "aufgabe")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| text(e, "sitzung").map(str::trim).filter(|s| !s.is_empty()));

        for k_val in knoten_liste {
            let Some(id) = k_val.as_str().and_then(|s| s.parse::<Id>().ok()) else {
                continue;
            };
            let aufgabe = basis_aufgabe
                .map(str::to_string)
                .unwrap_or_else(|| format!("knoten:{id}"));
            out.push(Beobachtung {
                knoten: id,
                aufgabe,
                richtig,
                tag,
                zeile: zeile.clone(),
            });
        }
    }
    out
}

/// Computes the complete diagnostic state directly from append-only session events.
pub fn aus_events(events: &[Event]) -> DiagnostikStand {
    aus_beobachtungen(&beobachtungen_aus_events(events))
}

/// Loads all session logs from `vault` and derives the current diagnostic state.
pub fn laden(vault: &Vault) -> Result<DiagnostikStand> {
    let gelesen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?;
    Ok(aus_events(&gelesen.events))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::gefuehrt::{beleg_melden, beleg_zurueck, Beleg};

    const K1: &str = "01JC8Z5Q6V3T9X0M2K4N7R8S1A";
    const K2: &str = "01JC8Z5Q6V3T9X0M2K4N7R8S1B";

    fn id(s: &str) -> Id {
        s.parse().unwrap()
    }

    fn ev(v: Value) -> Event {
        let Value::Object(map) = v else {
            panic!("expected object");
        };
        map
    }

    #[test]
    fn fehlkonzept_tag_serde_and_from_str_roundtrip() {
        for &tag in FehlkonzeptTag::ALLE {
            let json = serde_json::to_string(&tag).unwrap();
            let expected = format!("\"{}\"", tag.as_str());
            assert_eq!(json, expected);
            let parsed: FehlkonzeptTag = serde_json::from_str(&json).unwrap();
            assert_eq!(parsed, tag);
            assert_eq!(tag.as_str().parse::<FehlkonzeptTag>(), Ok(tag));
            assert!(!tag.anzeige().is_empty());
        }
        assert!("unbekannt".parse::<FehlkonzeptTag>().is_err());
    }

    #[test]
    fn erwartete_wahrscheinlichkeit_is_symmetric_and_nan_safe() {
        assert!((erwartete_wahrscheinlichkeit(1000.0, 1000.0) - 0.5).abs() < 1e-12);
        let p_hoch = erwartete_wahrscheinlichkeit(1250.0, 1000.0);
        let p_tief = erwartete_wahrscheinlichkeit(750.0, 1000.0);
        assert!(p_hoch > SLIP_SCHWELLE);
        assert!(p_tief < GUESS_SCHWELLE);
        assert!((p_hoch + p_tief - 1.0).abs() < 1e-12);

        // NaN / Inf safety
        assert_eq!(erwartete_wahrscheinlichkeit(f64::NAN, 1000.0), 0.5);
        assert_eq!(erwartete_wahrscheinlichkeit(1000.0, f64::INFINITY), 0.5);
        let ext = erwartete_wahrscheinlichkeit(1e9, -1e9);
        assert!(ext.is_finite() && ext > 0.99 && ext <= 1.0);
    }

    #[test]
    fn high_competence_isolated_sign_error_is_slip_and_repeat_becomes_verstaendnis() {
        let k = id(K1);
        let mut beobachtungen = Vec::new();
        // Build up high competence on k relative to easy tasks so P >= 0.75.
        for i in 0..16 {
            beobachtungen.push(Beobachtung {
                knoten: k,
                aufgabe: format!("easy-{i}"),
                richtig: true,
                tag: None,
                zeile: None,
            });
        }
        // First isolated sign error on an easy task -> Slip (Fluechtigkeit).
        beobachtungen.push(Beobachtung {
            knoten: k,
            aufgabe: "easy-0".into(),
            richtig: false,
            tag: Some(FehlkonzeptTag::Vorzeichen),
            zeile: Some("F = +kx statt -kx".into()),
        });
        // Second time the same sign error at the same node -> Verstaendnis!
        beobachtungen.push(Beobachtung {
            knoten: k,
            aufgabe: "easy-1".into(),
            richtig: false,
            tag: Some(FehlkonzeptTag::Vorzeichen),
            zeile: Some("wieder +kx".into()),
        });

        let stand = aus_beobachtungen(&beobachtungen);
        let erster_fehler = &stand.verlauf[16];
        assert!(erster_fehler.erwartet >= SLIP_SCHWELLE);
        assert_eq!(erster_fehler.hakt, Some(Hakt::Fluechtigkeit));
        assert!(erster_fehler.ist_slip);
        assert!(!erster_fehler.ist_geraten);

        let zweiter_fehler = &stand.verlauf[17];
        assert!(zweiter_fehler.erwartet >= SLIP_SCHWELLE);
        assert_eq!(zweiter_fehler.hakt, Some(Hakt::Verstaendnis));
        assert!(!zweiter_fehler.ist_slip);

        let muster = stand.knoten_muster(k);
        assert_eq!(muster.len(), 1);
        assert_eq!(muster[0].tag, FehlkonzeptTag::Vorzeichen);
        assert_eq!(muster[0].anzahl, 2);
        assert_eq!(muster[0].letzte_zeile.as_deref(), Some("wieder +kx"));
        assert_eq!(stand.hakt_fuer(k), Some(Hakt::Verstaendnis));
    }

    #[test]
    fn low_expected_probability_or_conceptual_tag_is_verstaendnis() {
        let k = id(K1);
        // Low competence (default 1000 vs 1000 => P = 0.50 < 0.75), even a single Vorzeichen error
        // is Verstaendnis because P < SLIP_SCHWELLE.
        let s1 = aus_beobachtungen(&[Beobachtung {
            knoten: k,
            aufgabe: "a1".into(),
            richtig: false,
            tag: Some(FehlkonzeptTag::Vorzeichen),
            zeile: None,
        }]);
        assert_eq!(s1.verlauf[0].hakt, Some(Hakt::Verstaendnis));
        assert!(!s1.verlauf[0].ist_slip);

        // High competence + conceptual tag (Bezugssystem) -> still Verstaendnis.
        let mut b = Vec::new();
        for i in 0..16 {
            b.push(Beobachtung {
                knoten: k,
                aufgabe: format!("t-{i}"),
                richtig: true,
                tag: None,
                zeile: None,
            });
        }
        b.push(Beobachtung {
            knoten: k,
            aufgabe: "t-0".into(),
            richtig: false,
            tag: Some(FehlkonzeptTag::Bezugssystem),
            zeile: Some("Corioliskraft im Inertialsystem".into()),
        });
        let s2 = aus_beobachtungen(&b);
        let last = s2.verlauf.last().unwrap();
        assert!(last.erwartet >= SLIP_SCHWELLE);
        assert_eq!(last.hakt, Some(Hakt::Verstaendnis));
        assert!(!last.ist_slip);
    }

    #[test]
    fn unexpected_hit_on_hard_task_flags_guess() {
        let k = id(K1);
        let mut b = Vec::new();
        // Drive node competence down and task difficulty up on "hard-1".
        for _ in 0..15 {
            b.push(Beobachtung {
                knoten: k,
                aufgabe: "hard-1".into(),
                richtig: false,
                tag: None,
                zeile: None,
            });
        }
        // Unexpected correct answer on "hard-1" -> flagged as Guess.
        b.push(Beobachtung {
            knoten: k,
            aufgabe: "hard-1".into(),
            richtig: true,
            tag: None,
            zeile: None,
        });

        let stand = aus_beobachtungen(&b);
        let treffer = stand.verlauf.last().unwrap();
        assert!(treffer.erwartet <= GUESS_SCHWELLE);
        assert!(treffer.ist_geraten);
        assert_eq!(treffer.hakt, None);
        assert_eq!(stand.knoten[&k].geraten, 1);
    }

    #[test]
    fn counts_are_sorted_by_frequency_and_withdrawn_events_are_ignored() {
        let events = vec![
            ev(json!({
                "art": "tutor_beleg",
                "id": "01JC8Z5Q6V3T9X0M2K4N7R8B01",
                "knoten": [K1],
                "ergebnis": "falsch",
                "hilfe": 0,
                "fehlkonzept": "einheit",
                "fehlkonzept_zeile": "N statt J"
            })),
            ev(json!({
                "art": "tutor_beleg",
                "id": "01JC8Z5Q6V3T9X0M2K4N7R8B02",
                "knoten": [K1],
                "ergebnis": "falsch",
                "hilfe": 0,
                "fehlkonzept": "vorzeichen"
            })),
            ev(json!({
                "art": "tutor_beleg",
                "id": "01JC8Z5Q6V3T9X0M2K4N7R8B03",
                "knoten": [K1],
                "ergebnis": "falsch",
                "hilfe": 0,
                "fehlkonzept": "vorzeichen",
                "fehlkonzept_zeile": "Minus verloren"
            })),
            ev(json!({
                "art": "tutor_beleg",
                "id": "01JC8Z5Q6V3T9X0M2K4N7R8B04",
                "knoten": [K2],
                "ergebnis": "falsch",
                "hilfe": 0,
                "fehlkonzept": "unzulaessige_naeherung"
            })),
            // Withdraw B04 so K2 has no entries.
            ev(json!({
                "art": "tutor_beleg_zurueck",
                "beleg": "01JC8Z5Q6V3T9X0M2K4N7R8B04"
            })),
            // Assisted correct solve is ignored for Elo.
            ev(json!({
                "art": "tutor_beleg",
                "id": "01JC8Z5Q6V3T9X0M2K4N7R8B05",
                "knoten": [K1],
                "ergebnis": "richtig",
                "hilfe": 2
            })),
        ];

        let stand = aus_events(&events);
        assert!(!stand.knoten.contains_key(&id(K2)));
        assert_eq!(stand.knoten[&id(K1)].beobachtungen, 3);
        let muster = stand.knoten_muster(id(K1));
        assert_eq!(muster.len(), 2);
        assert_eq!(muster[0].tag, FehlkonzeptTag::Vorzeichen);
        assert_eq!(muster[0].anzahl, 2);
        assert_eq!(muster[0].letzte_zeile.as_deref(), Some("Minus verloren"));
        assert_eq!(muster[1].tag, FehlkonzeptTag::Einheit);
        assert_eq!(muster[1].anzahl, 1);

        let gesamt = stand.gesamt_muster();
        assert_eq!(gesamt, muster);
    }

    #[test]
    fn vault_roundtrip_via_beleg_melden_and_zurueck() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let k_dir = v.path("knoten");
        std::fs::create_dir_all(&k_dir).unwrap();
        std::fs::write(
            k_dir.join(format!("{K1}-energie.md")),
            format!("---\nid: {K1}\ntyp: knoten\nschema: 1\ntitel: Energie\naussage: x\n---\n"),
        )
        .unwrap();

        let (sitzung, _) = beleg_melden(
            &v,
            &Beleg {
                knoten: vec![K1.into()],
                ergebnis: "falsch".into(),
                fehlkonzept: Some("bezugssystem".into()),
                fehlkonzept_zeile: Some("Scheinkraft vergessen".into()),
                ..Beleg::default()
            },
        )
        .unwrap();
        let (_, b2) = beleg_melden(
            &v,
            &Beleg {
                sitzung: Some(sitzung.to_string()),
                knoten: vec![K1.into()],
                ergebnis: "falsch".into(),
                fehlkonzept: Some("einheit".into()),
                ..Beleg::default()
            },
        )
        .unwrap();
        beleg_zurueck(&v, &b2.to_string()).unwrap();

        let stand = laden(&v).unwrap();
        let muster = stand.knoten_muster(id(K1));
        assert_eq!(muster.len(), 1);
        assert_eq!(muster[0].tag, FehlkonzeptTag::Bezugssystem);
        assert_eq!(muster[0].anzahl, 1);
        assert_eq!(
            muster[0].letzte_zeile.as_deref(),
            Some("Scheinkraft vergessen")
        );
    }

    #[test]
    fn laden_respects_learning_state_reset() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let k_dir = v.path("knoten");
        std::fs::create_dir_all(&k_dir).unwrap();
        std::fs::write(
            k_dir.join(format!("{K1}-energie.md")),
            format!("---\nid: {K1}\ntyp: knoten\nschema: 1\ntitel: Energie\naussage: x\n---\n"),
        )
        .unwrap();

        beleg_melden(
            &v,
            &Beleg {
                knoten: vec![K1.into()],
                ergebnis: "falsch".into(),
                fehlkonzept: Some("vorzeichen".into()),
                fehlkonzept_zeile: Some("Alt".into()),
                ..Beleg::default()
            },
        )
        .unwrap();
        assert_eq!(laden(&v).unwrap().knoten_muster(id(K1)).len(), 1);

        let t_reset = chrono::Local::now().fixed_offset() + chrono::Duration::seconds(5);
        zuruecksetzen::zuruecksetzen(&v, &zuruecksetzen::Auswahl::default(), t_reset).unwrap();

        let nachher = laden(&v).unwrap();
        assert!(nachher.knoten.is_empty());
        assert!(nachher.knoten_muster(id(K1)).is_empty());
    }
}
