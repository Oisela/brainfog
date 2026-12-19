//! Grading by a yes/no rubric (FL10): the criteria are data in code, a judge (model or person)
//! only says yes or no per criterion, and the score is counted here. Several runs of the judge
//! are merged by majority; how much they agreed is the confidence. Plain code, no model.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

/// One criterion: met (1) or not (0), worth `gewicht` points.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RubrikPunkt.ts"))]
pub struct RubrikPunkt {
    pub id: String,
    pub beschreibung: String,
    pub gewicht: u32,
}

/// One yes/no judgment for a single criterion (owned form for JSON and IPC).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RubrikUrteil.ts"))]
pub struct RubrikUrteil {
    pub id: String,
    pub erfuellt: bool,
}

/// The counted result of one set of judgments; the id lists follow the rubric order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RubrikErgebnis.ts"))]
pub struct RubrikErgebnis {
    /// `erreicht / maximal`, in `0.0..=1.0`.
    pub score: f64,
    pub erreicht: u32,
    pub maximal: u32,
    pub erfuellt: Vec<String>,
    pub fehlend: Vec<String>,
}

/// The majority over several runs, with how sure it is.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KonsensErgebnis.ts"))]
pub struct KonsensErgebnis {
    pub ergebnis: RubrikErgebnis,
    /// Mean share of runs that agree with the majority, per criterion; 1.0 = all agree.
    pub konfidenz: f64,
    /// Criteria the runs disagreed on: to be checked again.
    pub strittig: Vec<String>,
}

/// Unique ids, weights above 0, at least one criterion.
fn rubrik_pruefen(rubrik: &[RubrikPunkt]) -> Result<()> {
    if rubrik.is_empty() {
        return Err(Error::Rejected("Die Rubrik hat keinen Punkt.".into()));
    }
    let mut ids = HashSet::new();
    for p in rubrik {
        if p.gewicht == 0 {
            return Err(Error::Rejected(format!(
                "Rubrik-Punkt „{}“ hat Gewicht 0.",
                p.id
            )));
        }
        if !ids.insert(p.id.as_str()) {
            return Err(Error::Rejected(format!(
                "Rubrik-Punkt „{}“ steht doppelt.",
                p.id
            )));
        }
    }
    Ok(())
}

/// One yes/no per criterion, in rubric order. Unknown, doubled and missing ids are refused:
/// a judge that skipped a criterion must not silently count as „no“.
fn urteile_ordnen(rubrik: &[RubrikPunkt], urteile: &[(&str, bool)]) -> Result<Vec<bool>> {
    let mut ja: Vec<Option<bool>> = vec![None; rubrik.len()];
    for &(id, erfuellt) in urteile {
        let Some(i) = rubrik.iter().position(|p| p.id == id) else {
            return Err(Error::Rejected(format!(
                "Urteil zu unbekanntem Punkt „{id}“."
            )));
        };
        if ja[i].replace(erfuellt).is_some() {
            return Err(Error::Rejected(format!("Punkt „{id}“ doppelt beurteilt.")));
        }
    }
    ja.iter()
        .zip(rubrik)
        .map(|(j, p)| j.ok_or_else(|| Error::Rejected(format!("Urteil zu „{}“ fehlt.", p.id))))
        .collect()
}

fn zaehlen(rubrik: &[RubrikPunkt], ja: &[bool]) -> RubrikErgebnis {
    let maximal = rubrik.iter().map(|p| p.gewicht).sum();
    let erreicht = rubrik
        .iter()
        .zip(ja)
        .filter(|(_, j)| **j)
        .map(|(p, _)| p.gewicht)
        .sum();
    let ids = |wert: bool| {
        rubrik
            .iter()
            .zip(ja)
            .filter(|(_, j)| **j == wert)
            .map(|(p, _)| p.id.clone())
            .collect()
    };
    RubrikErgebnis {
        score: f64::from(erreicht) / f64::from(maximal),
        erreicht,
        maximal,
        erfuellt: ids(true),
        fehlend: ids(false),
    }
}

/// Counts one set of judgments `(id, erfuellt)` against the rubric.
pub fn bewerte_rubrik(rubrik: &[RubrikPunkt], urteile: &[(&str, bool)]) -> Result<RubrikErgebnis> {
    rubrik_pruefen(rubrik)?;
    Ok(zaehlen(rubrik, &urteile_ordnen(rubrik, urteile)?))
}

/// Self-consistency over 1..n runs of the judge: majority per criterion (a tie counts as
/// „no“, so a doubtful point earns nothing), confidence and the disputed criteria.
pub fn konsens_rubrik(
    rubrik: &[RubrikPunkt],
    durchlaeufe: &[Vec<(&str, bool)>],
) -> Result<KonsensErgebnis> {
    rubrik_pruefen(rubrik)?;
    if durchlaeufe.is_empty() {
        return Err(Error::Rejected("Kein Durchlauf zum Auswerten.".into()));
    }
    let laeufe = durchlaeufe
        .iter()
        .map(|u| urteile_ordnen(rubrik, u))
        .collect::<Result<Vec<_>>>()?;
    let n = laeufe.len();
    let mut mehrheit = Vec::with_capacity(rubrik.len());
    let mut einig = 0.0;
    let mut strittig = Vec::new();
    for (i, p) in rubrik.iter().enumerate() {
        let ja = laeufe.iter().filter(|l| l[i]).count();
        mehrheit.push(2 * ja > n);
        einig += ja.max(n - ja) as f64 / n as f64;
        if ja != 0 && ja != n {
            strittig.push(p.id.clone());
        }
    }
    Ok(KonsensErgebnis {
        ergebnis: zaehlen(rubrik, &mehrheit),
        konfidenz: einig / rubrik.len() as f64,
        strittig,
    })
}

/// JSON/IPC form of [`bewerte_rubrik`]: counts one set of yes/no judgments without a model call.
pub fn bewerte_urteile(rubrik: &[RubrikPunkt], urteile: &[RubrikUrteil]) -> Result<RubrikErgebnis> {
    let paare: Vec<(&str, bool)> = urteile
        .iter()
        .map(|u| (u.id.as_str(), u.erfuellt))
        .collect();
    bewerte_rubrik(rubrik, &paare)
}

/// JSON/IPC form of [`konsens_rubrik`]: merges 1..n yes/no judgment runs by majority with
/// confidence and disputed criteria.
pub fn konsens_urteile(
    rubrik: &[RubrikPunkt],
    durchlaeufe: &[Vec<RubrikUrteil>],
) -> Result<KonsensErgebnis> {
    let laeufe: Vec<Vec<(&str, bool)>> = durchlaeufe
        .iter()
        .map(|lauf| lauf.iter().map(|u| (u.id.as_str(), u.erfuellt)).collect())
        .collect();
    konsens_rubrik(rubrik, &laeufe)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rubrik() -> Vec<RubrikPunkt> {
        [("ansatz", 2), ("einheit", 1), ("ergebnis", 1)]
            .map(|(id, gewicht)| RubrikPunkt {
                id: id.into(),
                beschreibung: format!("{id} stimmt"),
                gewicht,
            })
            .to_vec()
    }

    #[test]
    fn all_met_gives_full_score() {
        let e = bewerte_rubrik(
            &rubrik(),
            &[("ansatz", true), ("einheit", true), ("ergebnis", true)],
        )
        .unwrap();
        assert_eq!((e.score, e.erreicht, e.maximal), (1.0, 4, 4));
        assert!(e.fehlend.is_empty());
    }

    #[test]
    fn partly_met_counts_the_weights() {
        // Order of the judgments does not matter; the lists follow the rubric.
        let e = bewerte_rubrik(
            &rubrik(),
            &[("ergebnis", true), ("ansatz", false), ("einheit", true)],
        )
        .unwrap();
        assert_eq!((e.score, e.erreicht, e.maximal), (0.5, 2, 4));
        assert_eq!(e.erfuellt, ["einheit", "ergebnis"]);
        assert_eq!(e.fehlend, ["ansatz"]);
    }

    #[test]
    fn bad_rubrics_and_judgments_are_refused() {
        let alle = [("ansatz", true), ("einheit", true), ("ergebnis", true)];
        assert!(bewerte_rubrik(&[], &[]).is_err());
        let mut null = rubrik();
        null[1].gewicht = 0;
        assert!(bewerte_rubrik(&null, &alle).is_err());
        let mut doppelt = rubrik();
        doppelt[2].id = "ansatz".into();
        assert!(bewerte_rubrik(&doppelt, &alle).is_err());
        let r = rubrik();
        assert!(bewerte_rubrik(&r, &[("ansatz", true), ("einheit", true)]).is_err());
        assert!(bewerte_rubrik(&r, &[alle[0], alle[1], alle[2], ("skizze", true)]).is_err());
        assert!(bewerte_rubrik(&r, &[alle[0], alle[1], alle[2], ("ansatz", false)]).is_err());
    }

    #[test]
    fn full_agreement_is_full_confidence() {
        let lauf = vec![("ansatz", true), ("einheit", false), ("ergebnis", true)];
        let k = konsens_rubrik(&rubrik(), &[lauf.clone(), lauf.clone(), lauf]).unwrap();
        assert_eq!(k.konfidenz, 1.0);
        assert!(k.strittig.is_empty());
        assert_eq!(k.ergebnis.erreicht, 3);
    }

    #[test]
    fn two_of_three_win_but_lower_the_confidence() {
        let ja = vec![("ansatz", true), ("einheit", true), ("ergebnis", true)];
        let nein = vec![("ansatz", false), ("einheit", true), ("ergebnis", true)];
        let k = konsens_rubrik(&rubrik(), &[ja.clone(), nein, ja]).unwrap();
        assert_eq!(k.ergebnis.erfuellt, ["ansatz", "einheit", "ergebnis"]);
        assert_eq!(k.strittig, ["ansatz"]);
        assert!((k.konfidenz - (2.0 / 3.0 + 1.0 + 1.0) / 3.0).abs() < 1e-12);
        assert!(k.konfidenz < 1.0);
    }

    #[test]
    fn a_tie_counts_as_no_and_no_runs_are_refused() {
        let ja = vec![("ansatz", true), ("einheit", true), ("ergebnis", true)];
        let nein = vec![("ansatz", false), ("einheit", true), ("ergebnis", true)];
        let k = konsens_rubrik(&rubrik(), &[ja, nein]).unwrap();
        assert_eq!(k.ergebnis.fehlend, ["ansatz"]);
        assert!(konsens_rubrik(&rubrik(), &[]).is_err());
        assert!(konsens_rubrik(&rubrik(), &[vec![("ansatz", true)]]).is_err());
    }

    fn urteil(id: &str, erfuellt: bool) -> RubrikUrteil {
        RubrikUrteil {
            id: id.into(),
            erfuellt,
        }
    }

    #[test]
    fn owned_judgments_evaluate_and_roundtrip_json() {
        let json_urteile = serde_json::json!([
            {"id": "ergebnis", "erfuellt": true},
            {"id": "ansatz", "erfuellt": false},
            {"id": "einheit", "erfuellt": true}
        ]);
        let urteile: Vec<RubrikUrteil> = serde_json::from_value(json_urteile).unwrap();
        let e = bewerte_urteile(&rubrik(), &urteile).unwrap();
        assert_eq!((e.score, e.erreicht, e.maximal), (0.5, 2, 4));
        assert_eq!(e.erfuellt, ["einheit", "ergebnis"]);
        assert_eq!(e.fehlend, ["ansatz"]);
        let back: RubrikErgebnis =
            serde_json::from_value(serde_json::to_value(&e).unwrap()).unwrap();
        assert_eq!(back, e);
    }

    #[test]
    fn owned_consensus_handles_single_run_majority_tie_and_bad_ids() {
        let ja = vec![
            urteil("ansatz", true),
            urteil("einheit", true),
            urteil("ergebnis", true),
        ];
        let nein = vec![
            urteil("ansatz", false),
            urteil("einheit", true),
            urteil("ergebnis", true),
        ];
        let einzeln = konsens_urteile(&rubrik(), std::slice::from_ref(&nein)).unwrap();
        assert_eq!(einzeln.konfidenz, 1.0);
        assert!(einzeln.strittig.is_empty());
        assert_eq!(einzeln.ergebnis, bewerte_urteile(&rubrik(), &nein).unwrap());

        let mehrheit = konsens_urteile(&rubrik(), &[ja.clone(), nein.clone(), ja.clone()]).unwrap();
        assert_eq!(
            mehrheit.ergebnis.erfuellt,
            ["ansatz", "einheit", "ergebnis"]
        );
        assert_eq!(mehrheit.strittig, ["ansatz"]);
        assert!((mehrheit.konfidenz - (2.0 / 3.0 + 1.0 + 1.0) / 3.0).abs() < 1e-12);
        let back: KonsensErgebnis =
            serde_json::from_value(serde_json::to_value(&mehrheit).unwrap()).unwrap();
        assert_eq!(back, mehrheit);

        let patt = konsens_urteile(&rubrik(), &[ja, nein]).unwrap();
        assert_eq!(patt.ergebnis.fehlend, ["ansatz"]);
        assert_eq!(patt.strittig, ["ansatz"]);
        assert!((patt.konfidenz - (0.5 + 1.0 + 1.0) / 3.0).abs() < 1e-12);

        assert!(konsens_urteile(&rubrik(), &[]).is_err());
        assert!(bewerte_urteile(
            &rubrik(),
            &[
                urteil("ansatz", true),
                urteil("einheit", true),
                urteil("unbekannt", true),
            ],
        )
        .is_err());
    }

    #[cfg(feature = "ts")]
    #[test]
    fn ts_bindings_use_numbers_not_bigint() {
        use ts_rs::{Config, TS};
        let cfg = Config::from_env();
        let erg = RubrikErgebnis::decl(&cfg);
        assert!(erg.contains("score: number"), "{erg}");
        assert!(erg.contains("erreicht: number"), "{erg}");
        assert!(erg.contains("maximal: number"), "{erg}");
        assert!(!erg.contains("bigint"), "{erg}");
        let kons = KonsensErgebnis::decl(&cfg);
        assert!(kons.contains("konfidenz: number"), "{kons}");
        assert!(kons.contains("strittig: Array<string>"), "{kons}");
    }
}
