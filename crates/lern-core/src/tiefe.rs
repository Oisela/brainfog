//! How deep an hour goes (0.8.21): everything with the derivation, the core ideas, or only what an
//! exam asks. The learner picks it at the start of a lesson; the plan suggests one when the exam is
//! near. The choice is a field of the `start` event (`tiefe`), read by `wo_bin_ich` and by the tutor.

use std::str::FromStr;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use crate::{zeitplan, Result, Vault};

/// An exam this many days away or less: only what matters for it.
const WICHTIGSTES_BIS_TAGE: i64 = 7;
/// An exam this many days away or less: the core ideas.
const KNAPP_BIS_TAGE: i64 = 21;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Tiefe.ts"))]
pub enum Tiefe {
    /// Everything, with the derivation.
    #[default]
    Voll,
    /// The core ideas.
    Knapp,
    /// Only what an exam asks, for little time.
    Wichtigstes,
}

impl Tiefe {
    pub fn as_str(self) -> &'static str {
        match self {
            Tiefe::Voll => "voll",
            Tiefe::Knapp => "knapp",
            Tiefe::Wichtigstes => "wichtigstes",
        }
    }

    /// What the tutor does at this depth, one sentence for its prompt.
    pub fn satz(self) -> &'static str {
        match self {
            Tiefe::Voll => "Alles mit Herleitung, in Ruhe.",
            Tiefe::Knapp => "Nur die Kernideen, Herleitungen nur auf Nachfrage.",
            Tiefe::Wichtigstes => {
                "Nur das, was eine Prüfung verlangt: Ergebnis, Bedingungen, ein Beispiel; keine Herleitung, keine Abstecher."
            }
        }
    }
}

impl FromStr for Tiefe {
    type Err = String;
    fn from_str(s: &str) -> std::result::Result<Self, String> {
        match s.trim() {
            "voll" => Ok(Tiefe::Voll),
            "knapp" => Ok(Tiefe::Knapp),
            "wichtigstes" => Ok(Tiefe::Wichtigstes),
            x => Err(format!("Unbekannte Tiefe {x:?}.")),
        }
    }
}

/// What the plan suggests, and why.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TiefeVorschlag.ts"))]
pub struct TiefeVorschlag {
    pub tiefe: Tiefe,
    pub grund: String,
}

/// A suggestion from the days to the next exam; `None` when it is far away or there is none (then
/// `voll` stands without a word).
pub fn vorschlag(vault: &Vault, heute: NaiveDate) -> Result<Option<TiefeVorschlag>> {
    let Some(z) = zeitplan::naechstes_ziel(vault, heute)? else {
        return Ok(None);
    };
    let tiefe = match z.tage_bis {
        t if t < 0 => return Ok(None),
        t if t <= WICHTIGSTES_BIS_TAGE => Tiefe::Wichtigstes,
        t if t <= KNAPP_BIS_TAGE => Tiefe::Knapp,
        _ => return Ok(None),
    };
    let tage = match z.tage_bis {
        0 => "heute".to_string(),
        1 => "morgen".to_string(),
        n => format!("in {n} Tagen"),
    };
    Ok(Some(TiefeVorschlag {
        tiefe,
        grund: format!(
            "Die nächste Prüfung ({}) ist {tage}.",
            z.kurz.as_deref().unwrap_or(&z.titel)
        ),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_words_are_the_log_values_and_unknown_ones_are_refused() {
        for t in [Tiefe::Voll, Tiefe::Knapp, Tiefe::Wichtigstes] {
            assert_eq!(t.as_str().parse::<Tiefe>().unwrap(), t);
            assert_eq!(serde_json::to_value(t).unwrap(), t.as_str());
        }
        assert!("tief".parse::<Tiefe>().is_err());
        assert_eq!(Tiefe::default(), Tiefe::Voll);
    }

    #[test]
    fn no_exam_means_no_suggestion() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let tag = NaiveDate::from_ymd_opt(2026, 12, 5).unwrap();
        assert_eq!(vorschlag(&v, tag).unwrap(), None);
    }
}
