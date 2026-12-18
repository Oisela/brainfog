//! On-demand app help fed directly from the app's bundled sources (`ansichten.json`,
//! `kuerzel.json`, `neuigkeiten.json`), so the tutor knows views, shortcuts and release
//! highlights without duplicating docs or bloating the system prompt.

#[cfg(test)]
use std::collections::BTreeMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::neuigkeiten;

const ANSICHTEN_JSON: &str = include_str!("../../../app/src/layout/ansichten.json");
const KUERZEL_JSON: &str = include_str!("../../../app/src/layout/kuerzel.json");

/// Caps news entries per response so an unfiltered call never dumps the whole release history.
const MAX_NEUIGKEITEN: usize = 15;

#[derive(Debug, Clone, Deserialize)]
struct AnsichtenDatei {
    orte: Vec<OrtEintrag>,
    extra: Vec<ExtraAnsicht>,
    versteckt: Vec<VersteckteAnsicht>,
}

#[derive(Debug, Clone, Deserialize)]
struct OrtEintrag {
    titel: String,
    #[serde(default)]
    kuerzel: Option<String>,
    ansicht: String,
    bereich: String,
}

#[derive(Debug, Clone, Deserialize)]
struct ExtraAnsicht {
    id: String,
    titel: String,
}

#[derive(Debug, Clone, Deserialize)]
struct VersteckteAnsicht {
    id: String,
    titel: String,
    ort: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnsichtInfo {
    pub id: String,
    pub titel: String,
    pub lage: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kuerzel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unter: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct KuerzelDatei {
    #[cfg(test)]
    ziffern: BTreeMap<String, String>,
    eintraege: Vec<KuerzelInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KuerzelInfo {
    pub gruppe: String,
    pub taste: String,
    pub beschreibung: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct NeuigkeitTreffer {
    pub version: String,
    pub id: String,
    pub titel: String,
    pub satz: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ziel: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub probier: Option<String>,
}

struct Daten {
    ansichten: Vec<AnsichtInfo>,
    #[cfg(test)]
    ziffern: BTreeMap<String, String>,
    kuerzel: Vec<KuerzelInfo>,
}

fn daten() -> &'static Daten {
    static DATEN: OnceLock<Daten> = OnceLock::new();
    DATEN.get_or_init(|| {
        let a: AnsichtenDatei =
            serde_json::from_str(ANSICHTEN_JSON).expect("bundled ansichten.json is valid");
        let k: KuerzelDatei =
            serde_json::from_str(KUERZEL_JSON).expect("bundled kuerzel.json is valid");

        let mut ansichten = Vec::new();
        for o in a.orte {
            ansichten.push(AnsichtInfo {
                id: o.ansicht,
                titel: o.titel,
                lage: o.bereich,
                kuerzel: o.kuerzel,
                unter: None,
            });
        }
        for e in a.extra {
            ansichten.push(AnsichtInfo {
                id: e.id,
                titel: e.titel,
                lage: "oben_rechts".into(),
                kuerzel: None,
                unter: None,
            });
        }
        for v in a.versteckt {
            ansichten.push(AnsichtInfo {
                id: v.id,
                titel: v.titel,
                lage: "versteckt".into(),
                kuerzel: None,
                unter: Some(v.ort),
            });
        }

        Daten {
            ansichten,
            #[cfg(test)]
            ziffern: k.ziffern,
            kuerzel: k.eintraege,
        }
    })
}

fn begriffe(stichwort: Option<&str>) -> Vec<String> {
    stichwort
        .unwrap_or_default()
        .to_lowercase()
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

fn passt(begriffe: &[String], felder: &[Option<&str>]) -> bool {
    if begriffe.is_empty() {
        return true;
    }
    let text = felder
        .iter()
        .flatten()
        .copied()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    begriffe.iter().all(|b| text.contains(b))
}

/// Queries bundled views, shortcuts and release highlights on demand.
pub fn abfragen(stichwort: Option<&str>, bereich: Option<&str>) -> Result<Value, String> {
    let bereich = bereich
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
        .unwrap_or_else(|| "alle".into());

    let (mit_ansichten, mit_kuerzel, mit_neuigkeiten) = match bereich.as_str() {
        "alle" => (true, true, true),
        "ansichten" => (true, false, false),
        "kuerzel" => (false, true, false),
        "neuigkeiten" => (false, false, true),
        other => {
            return Err(format!(
                "Fehler: Unbekannter Bereich `{other}`. Erlaubt: neuigkeiten, kuerzel, ansichten, alle."
            ));
        }
    };

    let suche = begriffe(stichwort);
    let d = daten();
    let mut antwort = serde_json::Map::new();
    let mut treffer = 0usize;

    if mit_ansichten {
        let liste: Vec<&AnsichtInfo> = d
            .ansichten
            .iter()
            .filter(|a| {
                passt(
                    &suche,
                    &[
                        Some(&a.id),
                        Some(&a.titel),
                        Some(&a.lage),
                        a.kuerzel.as_deref(),
                        a.unter.as_deref(),
                    ],
                )
            })
            .collect();
        treffer += liste.len();
        antwort.insert("ansichten".into(), serde_json::to_value(liste).unwrap());
    }

    if mit_kuerzel {
        let liste: Vec<&KuerzelInfo> = d
            .kuerzel
            .iter()
            .filter(|k| {
                passt(
                    &suche,
                    &[Some(&k.gruppe), Some(&k.taste), Some(&k.beschreibung)],
                )
            })
            .collect();
        treffer += liste.len();
        antwort.insert("kuerzel".into(), serde_json::to_value(liste).unwrap());
    }

    if mit_neuigkeiten {
        let aktuell = neuigkeiten::aktuell();
        let versionen = neuigkeiten::versionen();
        let mut liste = Vec::new();
        if suche.is_empty() {
            // Without a filter, show only the latest release to keep the answer lean.
            if let Some(v) = versionen.first() {
                for n in neuigkeiten::eintraege(v).unwrap_or_default() {
                    if liste.len() >= MAX_NEUIGKEITEN {
                        break;
                    }
                    liste.push(NeuigkeitTreffer {
                        version: v.clone(),
                        id: n.id,
                        titel: n.titel,
                        satz: n.satz,
                        ziel: n.ziel,
                        probier: n.probier,
                    });
                }
            }
        } else {
            'outer: for v in &versionen {
                for n in neuigkeiten::eintraege(v).unwrap_or_default() {
                    if passt(
                        &suche,
                        &[
                            Some(v.as_str()),
                            Some(&n.id),
                            Some(&n.titel),
                            Some(&n.satz),
                            n.ziel.as_deref(),
                            n.probier.as_deref(),
                        ],
                    ) {
                        liste.push(NeuigkeitTreffer {
                            version: v.clone(),
                            id: n.id,
                            titel: n.titel,
                            satz: n.satz,
                            ziel: n.ziel,
                            probier: n.probier,
                        });
                        if liste.len() >= MAX_NEUIGKEITEN {
                            break 'outer;
                        }
                    }
                }
            }
        }
        treffer += liste.len();
        antwort.insert("aktuell".into(), json!(aktuell));
        antwort.insert("neuigkeiten".into(), serde_json::to_value(liste).unwrap());
    }

    antwort.insert("bereich".into(), json!(bereich));
    antwort.insert("treffer".into(), json!(treffer));
    if treffer == 0 {
        let q = stichwort.unwrap_or_default().trim();
        antwort.insert("hinweis".into(), json!(format!("Keine Treffer für „{q}“.")));
    }

    Ok(Value::Object(antwort))
}

/// Exposed for consistency tests against the bundled JSON files.
#[cfg(test)]
pub(crate) fn ziffern() -> &'static BTreeMap<String, String> {
    &daten().ziffern
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_data_is_consistent_across_views_and_shortcuts() {
        let d = daten();
        assert!(d.ansichten.iter().any(|a| a.id == "heute"));
        assert!(d.ansichten.iter().any(|a| a.id == "tutor"));
        assert!(d.ansichten.iter().any(|a| a.id == "wiederholen"));
        assert!(d
            .ansichten
            .iter()
            .any(|a| a.id == "bau" && a.unter.as_deref() == Some("einstellungen")));

        for (ziffer, ansicht_id) in ziffern() {
            let taste = format!("Strg+{ziffer}");
            assert!(
                d.kuerzel.iter().any(|k| k.taste == taste),
                "missing shortcut entry for {taste}"
            );
            assert!(
                d.ansichten.iter().any(|a| &a.id == ansicht_id),
                "ZIFFERN points to unknown view {ansicht_id}"
            );
        }

        // Every header shortcut in ansichten.json must also exist in kuerzel.json.
        for a in &d.ansichten {
            if let Some(k) = &a.kuerzel {
                assert!(
                    d.kuerzel.iter().any(|e| &e.taste == k),
                    "view {} has shortcut {k} missing from kuerzel.json",
                    a.id
                );
            }
        }
    }

    #[test]
    fn searches_shortcuts_views_and_news_by_keyword() {
        let k = abfragen(Some("Alt+T"), Some("kuerzel")).unwrap();
        assert!(k["treffer"].as_u64().unwrap() >= 1);
        assert!(k.get("ansichten").is_none() && k.get("neuigkeiten").is_none());
        assert!(k["kuerzel"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["taste"] == "Alt+T"));

        let a = abfragen(Some("Cortex"), Some("ansichten")).unwrap();
        assert_eq!(a["treffer"], 1);
        assert_eq!(a["ansichten"][0]["id"], "faecher");
        assert_eq!(a["ansichten"][0]["kuerzel"], "Strg+4");

        let n = abfragen(Some("Screenshots"), Some("neuigkeiten")).unwrap();
        assert!(n["treffer"].as_u64().unwrap() >= 1);
        assert_eq!(n["aktuell"], neuigkeiten::aktuell());
        assert!(n["neuigkeiten"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["id"] == "tutor-screenshots-paste-0847"));
    }

    #[test]
    fn default_bereich_returns_all_and_caps_unfiltered_news() {
        let alle = abfragen(None, None).unwrap();
        assert_eq!(alle["bereich"], "alle");
        assert!(alle["ansichten"].as_array().unwrap().len() >= 10);
        assert!(alle["kuerzel"].as_array().unwrap().len() >= 20);
        let n = alle["neuigkeiten"].as_array().unwrap();
        assert!(!n.is_empty() && n.len() <= MAX_NEUIGKEITEN);
        assert!(n.iter().all(|e| e["version"] == neuigkeiten::aktuell()));
    }

    #[test]
    fn unknown_keyword_returns_zero_hits_and_invalid_bereich_errors() {
        let leer = abfragen(Some("zzzz_unbekannt_1234"), Some("alle")).unwrap();
        assert_eq!(leer["treffer"], 0);
        assert!(leer["hinweis"]
            .as_str()
            .unwrap()
            .contains("zzzz_unbekannt_1234"));
        assert!(leer["ansichten"].as_array().unwrap().is_empty());
        assert!(leer["kuerzel"].as_array().unwrap().is_empty());
        assert!(leer["neuigkeiten"].as_array().unwrap().is_empty());

        let err = abfragen(None, Some("quatsch")).unwrap_err();
        assert!(err.contains("quatsch"));
    }

    #[test]
    fn multi_word_search_matches_across_fields() {
        let r = abfragen(Some("bild verdecken"), Some("neuigkeiten")).unwrap();
        assert!(r["treffer"].as_u64().unwrap() >= 1);
    }
}
