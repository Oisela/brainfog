//! Image occlusion: fields hidden on a picture (ray paths, field lines, circuit diagrams).
//! `bild_verdeckung` in the frontmatter of a card file or node (`docs/format/karten.md`,
//! "Bild verdecken").

use serde::{Deserialize, Serialize};

use crate::frontmatter::Document;

/// Some room for rounding when a field ends at the edge of the picture.
const RAND: f64 = 1e-6;

/// A picture with the fields that hide parts of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BildVerdeckung.ts"))]
pub struct BildVerdeckung {
    /// Relative to the vault, with `/`.
    pub bild_pfad: String,
    pub felder: Vec<VerdeckFeld>,
}

/// One hidden field. Coordinates are fractions of the picture (`0.0..=1.0`, origin top left),
/// so they hold at any resolution.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VerdeckFeld.ts"))]
pub struct VerdeckFeld {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub breite: f64,
    pub hoehe: f64,
    pub loesung: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub hinweis: Option<String>,
}

/// How a field looks while one field is asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MaskenZustand {
    /// Covered, not asked.
    Verdeckt,
    /// Covered and marked: this one is asked.
    Ziel,
    /// Visible.
    Aufgedeckt,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Maske {
    pub id: String,
    pub zustand: MaskenZustand,
}

/// Everything that is wrong, one line each; `Ok` if nothing is.
pub fn pruefe_bild_verdeckung(v: &BildVerdeckung) -> Result<(), Vec<String>> {
    let mut fehler = Vec::new();
    let pfad = v.bild_pfad.trim();
    if pfad.is_empty() {
        fehler.push("bild_pfad ist leer".to_string());
    } else if pfad.starts_with('/')
        || pfad.contains('\\')
        || pfad.contains(':')
        || pfad.split('/').any(|teil| teil == "..")
    {
        // Security: the picture must stay inside the vault.
        fehler.push(format!(
            "bild_pfad {pfad:?} muss relativ im Vault liegen (kein .., \\, : oder / am Anfang)"
        ));
    }
    if v.felder.is_empty() {
        fehler.push("keine Felder".to_string());
    }
    let mut ids = std::collections::BTreeSet::new();
    for (i, f) in v.felder.iter().enumerate() {
        let name = if f.id.trim().is_empty() {
            fehler.push(format!("Feld {}: leere id", i + 1));
            format!("Feld {}", i + 1)
        } else {
            if !ids.insert(f.id.trim()) {
                fehler.push(format!("Feld {}: id doppelt", f.id));
            }
            format!("Feld {}", f.id)
        };
        if f.loesung.trim().is_empty() {
            fehler.push(format!("{name}: leere loesung"));
        }
        let zahlen = [f.x, f.y, f.breite, f.hoehe];
        if zahlen.iter().any(|z| !z.is_finite()) {
            fehler.push(format!("{name}: Koordinate keine endliche Zahl"));
        } else if f.x < 0.0
            || f.y < 0.0
            || f.breite <= 0.0
            || f.hoehe <= 0.0
            || f.x + f.breite > 1.0 + RAND
            || f.y + f.hoehe > 1.0 + RAND
        {
            fehler.push(format!(
                "{name}: Rechteck liegt nicht im Bild (0..1, Breite und Höhe > 0)"
            ));
        }
    }
    if fehler.is_empty() {
        Ok(())
    } else {
        Err(fehler)
    }
}

/// The state of every field while `aktiv` is asked. `nur_aktives_verdecken`: only the asked
/// field is covered, the others stay visible as context; otherwise all are covered and the
/// asked one is marked. `None` if no field has the ID `aktiv`.
pub fn abfrage_masken(
    v: &BildVerdeckung,
    aktiv: &str,
    nur_aktives_verdecken: bool,
) -> Option<Vec<Maske>> {
    v.felder.iter().any(|f| f.id == aktiv).then(|| {
        v.felder
            .iter()
            .map(|f| Maske {
                id: f.id.clone(),
                zustand: if f.id == aktiv {
                    MaskenZustand::Ziel
                } else if nur_aktives_verdecken {
                    MaskenZustand::Aufgedeckt
                } else {
                    MaskenZustand::Verdeckt
                },
            })
            .collect()
    })
}

const FELD: &str = "bild_verdeckung";

/// `bild_verdeckung` of a card file or node as written: `None` without the field, the reasons
/// if it is unreadable or invalid.
pub(crate) fn gelesen(doc: &Document) -> Option<Result<BildVerdeckung, Vec<String>>> {
    let wert = doc.meta.get(FELD)?;
    Some(
        serde_yaml::from_value::<BildVerdeckung>(wert.clone())
            .map_err(|e| vec![format!("{FELD}: {e}")])
            .and_then(|v| pruefe_bild_verdeckung(&v).map(|()| v)),
    )
}

/// What the card shows: only a valid one, a broken one is left out (`lern pruefe` reports it).
pub(crate) fn von(doc: &Document) -> Option<BildVerdeckung> {
    gelesen(doc)?.ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feld(id: &str, x: f64, y: f64, breite: f64, hoehe: f64) -> VerdeckFeld {
        VerdeckFeld {
            id: id.into(),
            x,
            y,
            breite,
            hoehe,
            loesung: format!("Lösung {id}"),
            hinweis: None,
        }
    }

    /// A ray path through a thin lens, made up for the test.
    fn strahlengang() -> BildVerdeckung {
        BildVerdeckung {
            bild_pfad: "bilder/optik/linse.png".into(),
            felder: vec![
                VerdeckFeld {
                    hinweis: Some("Wo treffen sich die Strahlen?".into()),
                    ..feld("f", 0.6, 0.45, 0.05, 0.1)
                },
                feld("g", 0.0, 0.4, 0.2, 0.2),
                // Ends exactly at the corner of the picture.
                feld("b", 0.8, 0.7, 0.2, 0.3),
            ],
        }
    }

    fn fehler(v: &BildVerdeckung) -> Vec<String> {
        pruefe_bild_verdeckung(v).expect_err("must be rejected")
    }

    #[test]
    fn valid_occlusion_passes_and_survives_a_round_trip() {
        let v = strahlengang();
        assert_eq!(pruefe_bild_verdeckung(&v), Ok(()));
        let json = serde_json::to_string(&v).unwrap();
        assert_eq!(serde_json::from_str::<BildVerdeckung>(&json).unwrap(), v);
        // No hint, no key.
        assert_eq!(json.matches("hinweis").count(), 1);
        let yaml = serde_yaml::to_string(&v).unwrap();
        assert_eq!(serde_yaml::from_str::<BildVerdeckung>(&yaml).unwrap(), v);
    }

    #[test]
    fn paths_outside_the_vault_are_rejected() {
        for pfad in [
            "",
            "  ",
            "../secret.png",
            "bilder/../../secret.png",
            "/etc/passwd",
            "bilder\\linse.png",
            "C:/bilder/linse.png",
        ] {
            let v = BildVerdeckung {
                bild_pfad: pfad.into(),
                ..strahlengang()
            };
            assert_eq!(fehler(&v).len(), 1, "{pfad:?}");
        }
    }

    #[test]
    fn empty_and_duplicate_fields_are_rejected() {
        let mut v = strahlengang();
        v.felder.clear();
        assert_eq!(fehler(&v), ["keine Felder"]);

        let mut v = strahlengang();
        v.felder[1].id = "f".into();
        assert_eq!(fehler(&v), ["Feld f: id doppelt"]);

        let mut v = strahlengang();
        v.felder[0].id = " ".into();
        v.felder[1].loesung = String::new();
        assert_eq!(fehler(&v), ["Feld 1: leere id", "Feld g: leere loesung"]);
    }

    #[test]
    fn rectangles_must_lie_inside_the_picture() {
        for (x, y, b, h) in [
            (-0.1, 0.0, 0.2, 0.2),
            (0.0, -0.01, 0.2, 0.2),
            (0.9, 0.0, 0.2, 0.2),
            (0.0, 0.9, 0.2, 0.2),
            (0.1, 0.1, 0.0, 0.2),
            (0.1, 0.1, 0.2, -0.2),
            (f64::NAN, 0.1, 0.2, 0.2),
            (0.1, 0.1, f64::INFINITY, 0.2),
            (0.1, f64::NEG_INFINITY, 0.2, 0.2),
        ] {
            let mut v = strahlengang();
            v.felder[0] = feld("f", x, y, b, h);
            assert_eq!(fehler(&v).len(), 1, "{x} {y} {b} {h}");
        }
    }

    #[test]
    fn masks_for_both_modes() {
        let v = strahlengang();
        let zustaende = |nur: bool| -> Vec<(String, MaskenZustand)> {
            abfrage_masken(&v, "g", nur)
                .unwrap()
                .into_iter()
                .map(|m| (m.id, m.zustand))
                .collect()
        };
        use MaskenZustand::*;
        assert_eq!(
            zustaende(true),
            [
                ("f".into(), Aufgedeckt),
                ("g".into(), Ziel),
                ("b".into(), Aufgedeckt)
            ]
        );
        assert_eq!(
            zustaende(false),
            [
                ("f".into(), Verdeckt),
                ("g".into(), Ziel),
                ("b".into(), Verdeckt)
            ]
        );
        assert_eq!(abfrage_masken(&v, "gibt-es-nicht", true), None);
    }

    #[test]
    fn reads_from_frontmatter_and_reports_broken_ones() {
        let doc = crate::frontmatter::parse(
            "---\nid: x\nbild_verdeckung:\n  bild_pfad: bilder/schaltung.png\n  felder:\n  - {id: r1, x: 0.1, y: 0.1, breite: 0.2, hoehe: 0.1, loesung: '100 Ω'}\n---\n",
        )
        .unwrap();
        let v = von(&doc).unwrap();
        assert_eq!(v.felder[0].loesung, "100 Ω");
        assert_eq!(v.felder[0].hinweis, None);

        let ohne = crate::frontmatter::parse("---\nid: x\n---\n").unwrap();
        assert!(gelesen(&ohne).is_none());

        let kaputt =
            crate::frontmatter::parse("---\nid: x\nbild_verdeckung:\n  bild_pfad: ../a.png\n---\n")
                .unwrap();
        assert!(gelesen(&kaputt).unwrap().is_err());
        assert_eq!(von(&kaputt), None);
    }
}
