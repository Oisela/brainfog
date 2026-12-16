//! Checkpoints (idea-units) for card self-grading and calibration mirror against mock exams.
//!
//! Pure core functions without changing card file formats (`docs/FORMAT.md`) or UI.

use serde::{Deserialize, Serialize};

use super::{korrigierte_indizes, review_von};
use crate::fsrs::{AGAIN, EASY, GOOD, HARD};
use crate::log::Event;
use crate::probepruefung;

/// Weighted fulfillment share required for [`GOOD`].
pub const SCHWELLE_GUT: f64 = 0.75;
/// Minimum number of card reviews before calibration is classified.
pub const MIN_REVIEWS: usize = 5;
/// Minimum number of completed mock exams before calibration is classified.
pub const MIN_PRUEFUNGEN: usize = 1;
/// Tolerance band (`|selbst_quote - pruefung_quote| <= KALIBRIERUNG_TOLERANZ`) for `Passend`.
pub const KALIBRIERUNG_TOLERANZ: f64 = 0.10;
const EPS: f64 = 1e-9;

/// One checkpoint (idea-unit) on the back of a card.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pruefpunkt {
    pub text: String,
    pub erfuellt: bool,
    /// Missing a required checkpoint forces [`AGAIN`].
    pub pflicht: bool,
    /// Relative weight; non-positive or non-finite values default to `1.0`.
    pub gewicht: f64,
}

impl Pruefpunkt {
    pub fn neu(text: impl Into<String>, erfuellt: bool) -> Self {
        Self {
            text: text.into(),
            erfuellt,
            pflicht: false,
            gewicht: 1.0,
        }
    }

    pub fn pflicht(text: impl Into<String>, erfuellt: bool) -> Self {
        Self {
            text: text.into(),
            erfuellt,
            pflicht: true,
            gewicht: 1.0,
        }
    }
}

/// Derives a deterministic FSRS grade (`1..=4`) from checked idea-units.
///
/// Returns `None` for an empty list. Missing any required checkpoint or achieving `0 %` yields
/// [`AGAIN`]; partial fulfillment below [`SCHWELLE_GUT`] yields [`HARD`]; at least
/// [`SCHWELLE_GUT`] yields [`GOOD`]; all checkpoints fulfilled with `souveraen == true` yields
/// [`EASY`].
pub fn notenvorschlag_aus_pruefpunkten(punkte: &[Pruefpunkt], souveraen: bool) -> Option<u8> {
    if punkte.is_empty() {
        return None;
    }
    if punkte.iter().any(|p| p.pflicht && !p.erfuellt) {
        return Some(AGAIN);
    }
    let mut gesamt = 0.0;
    let mut erfuellt = 0.0;
    let mut alle = true;
    for p in punkte {
        let w = if p.gewicht.is_finite() && p.gewicht > 0.0 {
            p.gewicht
        } else {
            1.0
        };
        gesamt += w;
        if p.erfuellt {
            erfuellt += w;
        } else {
            alle = false;
        }
    }
    if erfuellt <= 0.0 {
        Some(AGAIN)
    } else if alle && souveraen {
        Some(EASY)
    } else if (erfuellt / gesamt) + EPS >= SCHWELLE_GUT {
        Some(GOOD)
    } else {
        Some(HARD)
    }
}

/// Parses checkpoints from existing card-back Markdown lists (`- [ ]`, `- [x]`, `- `, `* `)
/// without changing the card file format.
pub fn pruefpunkte_aus_text(text: &str) -> Vec<Pruefpunkt> {
    text.lines()
        .filter_map(|zeile| {
            let z = zeile.trim_start();
            let (erfuellt, rest) = [
                ("- [x] ", true),
                ("- [X] ", true),
                ("* [x] ", true),
                ("* [X] ", true),
                ("- [ ] ", false),
                ("* [ ] ", false),
                ("- ", false),
                ("* ", false),
            ]
            .into_iter()
            .find_map(|(prefix, ok)| z.strip_prefix(prefix).map(|r| (ok, r.trim())))?;
            (!rest.is_empty()).then(|| Pruefpunkt::neu(rest, erfuellt))
        })
        .collect()
}

/// Classification of self-grading vs. mock-exam accuracy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KalibrierungEinordnung {
    Ueberschaetzt,
    Passend,
    Unterschaetzt,
    ZuWenigDaten,
}

/// Comparison of historical card self-grading against completed mock-exam scores.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct KalibrierungsSpiegel {
    pub selbst_quote: f64,
    pub pruefung_quote: f64,
    /// `selbst_quote - pruefung_quote`.
    pub abweichung: f64,
    pub reviews: usize,
    pub pruefungen: usize,
    pub einordnung: KalibrierungEinordnung,
}

/// Compares the share of cards self-graded as [`GOOD`]/[`EASY`] against the achieved point ratio
/// across completed mock-exam evaluations ([`probepruefung::Auswertung`]).
pub fn kalibrierung_spiegel(
    reviews: &[Event],
    auswertungen: &[probepruefung::Auswertung],
) -> KalibrierungsSpiegel {
    let ueberspringen = korrigierte_indizes(reviews);
    let mut anzahl_reviews = 0usize;
    let mut bestanden = 0usize;
    for (i, e) in reviews.iter().enumerate() {
        if ueberspringen.contains(&i) {
            continue;
        }
        let Some((_, note, _)) = review_von(e) else {
            continue;
        };
        anzahl_reviews += 1;
        if note >= GOOD {
            bestanden += 1;
        }
    }

    let mut anzahl_pruefungen = 0usize;
    let mut erreicht_summe = 0.0;
    let mut max_summe = 0.0;
    for a in auswertungen {
        if !a.vollstaendig || !a.max.is_finite() || !a.erreicht.is_finite() || a.max <= 0.0 {
            continue;
        }
        anzahl_pruefungen += 1;
        erreicht_summe += a.erreicht.clamp(0.0, a.max);
        max_summe += a.max;
    }

    let selbst_quote = if anzahl_reviews > 0 {
        bestanden as f64 / anzahl_reviews as f64
    } else {
        0.0
    };
    let pruefung_quote = if max_summe > 0.0 {
        erreicht_summe / max_summe
    } else {
        0.0
    };
    let abweichung = selbst_quote - pruefung_quote;

    let einordnung = if anzahl_reviews < MIN_REVIEWS || anzahl_pruefungen < MIN_PRUEFUNGEN {
        KalibrierungEinordnung::ZuWenigDaten
    } else if abweichung > KALIBRIERUNG_TOLERANZ + EPS {
        KalibrierungEinordnung::Ueberschaetzt
    } else if abweichung < -(KALIBRIERUNG_TOLERANZ + EPS) {
        KalibrierungEinordnung::Unterschaetzt
    } else {
        KalibrierungEinordnung::Passend
    };

    KalibrierungsSpiegel {
        selbst_quote,
        pruefung_quote,
        abweichung,
        reviews: anzahl_reviews,
        pruefungen: anzahl_pruefungen,
        einordnung,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::{json, Map};

    use super::*;
    use crate::Id;

    fn review_event(karte: &str, note: u8, t: &str) -> Event {
        let mut m = Map::new();
        m.insert("art".into(), json!("review"));
        m.insert("karte".into(), json!(karte));
        m.insert("note".into(), json!(note));
        m.insert("t".into(), json!(t));
        m
    }

    fn auswertung(erreicht: f64, max: f64, vollstaendig: bool) -> probepruefung::Auswertung {
        probepruefung::Auswertung {
            probe: Id::new(),
            pruefung: Id::new(),
            max,
            erwartet: None,
            erreicht,
            differenz: None,
            minuten: 60.0,
            pause_min: 0.0,
            ueberzogen_min: 0.0,
            minuten_pro_punkt: None,
            soll_minuten_pro_punkt: None,
            teilaufgaben: Vec::new(),
            offen: Vec::new(),
            vollstaendig,
            pro_familie: Vec::new(),
            fehler: BTreeMap::new(),
            ignoriert: Vec::new(),
            note: None,
        }
    }

    #[test]
    fn notenvorschlag_leere_liste_gibt_none() {
        assert_eq!(notenvorschlag_aus_pruefpunkten(&[], false), None);
        assert_eq!(notenvorschlag_aus_pruefpunkten(&[], true), None);
    }

    #[test]
    fn notenvorschlag_null_prozent_gibt_again() {
        let punkte = vec![
            Pruefpunkt::neu("Formel exakt", false),
            Pruefpunkt::neu("Gültigkeitsbereich", false),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, false), Some(AGAIN));
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, true), Some(AGAIN));
    }

    #[test]
    fn notenvorschlag_pflichtpunkt_verfehlt_erzwingt_again() {
        let punkte = vec![
            Pruefpunkt::pflicht("Formel exakt", false),
            Pruefpunkt::neu("Gültigkeitsbereich", true),
            Pruefpunkt::neu("Größen definiert", true),
            Pruefpunkt::neu("Einheiten genannt", true),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, true), Some(AGAIN));
    }

    #[test]
    fn notenvorschlag_teilweise_erfuellt_gibt_hard() {
        let punkte = vec![
            Pruefpunkt::neu("Formel exakt", true),
            Pruefpunkt::neu("Gültigkeitsbereich", false),
            Pruefpunkt::neu("Größen definiert", false),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, false), Some(HARD));
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, true), Some(HARD));
    }

    #[test]
    fn notenvorschlag_schwelle_gut_und_randwerte() {
        // 3/4 = 0.75 -> GOOD even when souveraen is true (not all fulfilled).
        let drei_von_vier = vec![
            Pruefpunkt::pflicht("Formel exakt", true),
            Pruefpunkt::neu("Gültigkeitsbereich", true),
            Pruefpunkt::neu("Größen definiert", true),
            Pruefpunkt::neu("Grenzfall", false),
        ];
        assert_eq!(
            notenvorschlag_aus_pruefpunkten(&drei_von_vier, false),
            Some(GOOD)
        );
        assert_eq!(
            notenvorschlag_aus_pruefpunkten(&drei_von_vier, true),
            Some(GOOD)
        );

        // 2/3 = 0.666... < 0.75 -> HARD.
        let zwei_von_drei = vec![
            Pruefpunkt::neu("A", true),
            Pruefpunkt::neu("B", true),
            Pruefpunkt::neu("C", false),
        ];
        assert_eq!(
            notenvorschlag_aus_pruefpunkten(&zwei_von_drei, false),
            Some(HARD)
        );
    }

    #[test]
    fn notenvorschlag_alle_erfuellt_gut_oder_leicht() {
        let alle = vec![
            Pruefpunkt::pflicht("Formel exakt", true),
            Pruefpunkt::neu("Gültigkeitsbereich", true),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&alle, false), Some(GOOD));
        assert_eq!(notenvorschlag_aus_pruefpunkten(&alle, true), Some(EASY));
    }

    #[test]
    fn notenvorschlag_beruecksichtigt_gewichtung_und_sichert_ungueltige_gewichte() {
        let gewichtet = vec![
            Pruefpunkt {
                text: "Kernformel".into(),
                erfuellt: true,
                pflicht: false,
                gewicht: 3.0,
            },
            Pruefpunkt {
                text: "Nebenbemerkung".into(),
                erfuellt: false,
                pflicht: false,
                gewicht: 1.0,
            },
        ];
        assert_eq!(
            notenvorschlag_aus_pruefpunkten(&gewichtet, false),
            Some(GOOD)
        );

        let kaputtes_gewicht = vec![
            Pruefpunkt {
                text: "A".into(),
                erfuellt: true,
                pflicht: false,
                gewicht: f64::NAN,
            },
            Pruefpunkt {
                text: "B".into(),
                erfuellt: false,
                pflicht: false,
                gewicht: -2.0,
            },
        ];
        // Both fall back to weight 1.0 -> 50% -> HARD.
        assert_eq!(
            notenvorschlag_aus_pruefpunkten(&kaputtes_gewicht, false),
            Some(HARD)
        );
    }

    #[test]
    fn pruefpunkte_aus_text_parst_checklisten_und_aufzaehlungen() {
        let text = "\
Erklärung vorab.

- [ ] Formel exakt?
- [x] Gültigkeitsbereich genannt?
* [X] Größen definiert?
- Vorzeichen geprüft
*   
Normaler Absatz danach.";

        let punkte = pruefpunkte_aus_text(text);
        assert_eq!(
            punkte,
            vec![
                Pruefpunkt::neu("Formel exakt?", false),
                Pruefpunkt::neu("Gültigkeitsbereich genannt?", true),
                Pruefpunkt::neu("Größen definiert?", true),
                Pruefpunkt::neu("Vorzeichen geprüft", false),
            ]
        );
    }

    #[test]
    fn kalibrierung_ueberschaetzt() {
        // 5/5 reviews GOOD/EASY (1.0), mock exam 50/100 (0.5) -> +0.5 -> Ueberschaetzt.
        let reviews = vec![
            review_event("k1", GOOD, "2026-11-01T10:00:00+01:00"),
            review_event("k2", EASY, "2026-11-01T10:01:00+01:00"),
            review_event("k3", GOOD, "2026-11-01T10:02:00+01:00"),
            review_event("k4", GOOD, "2026-11-01T10:03:00+01:00"),
            review_event("k5", EASY, "2026-11-01T10:04:00+01:00"),
        ];
        let proben = vec![auswertung(50.0, 100.0, true)];

        let spiegel = kalibrierung_spiegel(&reviews, &proben);
        assert_eq!(spiegel.reviews, 5);
        assert_eq!(spiegel.pruefungen, 1);
        assert!((spiegel.selbst_quote - 1.0).abs() < 1e-9);
        assert!((spiegel.pruefung_quote - 0.5).abs() < 1e-9);
        assert!((spiegel.abweichung - 0.5).abs() < 1e-9);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::Ueberschaetzt);
    }

    #[test]
    fn kalibrierung_unterschaetzt() {
        // 2/5 reviews GOOD (0.4), mock exam 85/100 (0.85) -> -0.45 -> Unterschaetzt.
        let reviews = vec![
            review_event("k1", AGAIN, "2026-11-01T10:00:00+01:00"),
            review_event("k2", HARD, "2026-11-01T10:01:00+01:00"),
            review_event("k3", HARD, "2026-11-01T10:02:00+01:00"),
            review_event("k4", GOOD, "2026-11-01T10:03:00+01:00"),
            review_event("k5", GOOD, "2026-11-01T10:04:00+01:00"),
        ];
        let proben = vec![auswertung(85.0, 100.0, true)];

        let spiegel = kalibrierung_spiegel(&reviews, &proben);
        assert_eq!(spiegel.reviews, 5);
        assert_eq!(spiegel.pruefungen, 1);
        assert!((spiegel.selbst_quote - 0.4).abs() < 1e-9);
        assert!((spiegel.pruefung_quote - 0.85).abs() < 1e-9);
        assert!((spiegel.abweichung - (-0.45)).abs() < 1e-9);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::Unterschaetzt);
    }

    #[test]
    fn kalibrierung_passend_inklusive_toleranzgrenze() {
        // 8/10 reviews GOOD (0.80), two exams totaling 70/100 (0.70) -> +0.10 -> Passend.
        let mut reviews = Vec::new();
        for i in 0..8 {
            reviews.push(review_event(
                &format!("k{i}"),
                GOOD,
                "2026-11-01T10:00:00+01:00",
            ));
        }
        for i in 8..10 {
            reviews.push(review_event(
                &format!("k{i}"),
                HARD,
                "2026-11-01T10:00:00+01:00",
            ));
        }
        let proben = vec![auswertung(35.0, 50.0, true), auswertung(35.0, 50.0, true)];

        let spiegel = kalibrierung_spiegel(&reviews, &proben);
        assert_eq!(spiegel.reviews, 10);
        assert_eq!(spiegel.pruefungen, 2);
        assert!((spiegel.selbst_quote - 0.8).abs() < 1e-9);
        assert!((spiegel.pruefung_quote - 0.7).abs() < 1e-9);
        assert!((spiegel.abweichung - 0.1).abs() < 1e-9);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::Passend);
    }

    #[test]
    fn kalibrierung_zu_wenig_daten_und_unvollstaendige_proben() {
        // Too few reviews.
        let wenig_reviews = vec![review_event("k1", GOOD, "2026-11-01T10:00:00+01:00")];
        let proben = vec![auswertung(80.0, 100.0, true)];
        let spiegel = kalibrierung_spiegel(&wenig_reviews, &proben);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::ZuWenigDaten);
        assert_eq!(spiegel.reviews, 1);
        assert_eq!(spiegel.pruefungen, 1);

        // Enough reviews, but no completed mock exams (only incomplete or empty).
        let genug_reviews: Vec<Event> = (0..5)
            .map(|i| review_event(&format!("k{i}"), GOOD, "2026-11-01T10:00:00+01:00"))
            .collect();
        let unvollstaendig = vec![auswertung(20.0, 100.0, false)];
        let spiegel = kalibrierung_spiegel(&genug_reviews, &unvollstaendig);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::ZuWenigDaten);
        assert_eq!(spiegel.reviews, 5);
        assert_eq!(spiegel.pruefungen, 0);
        assert!((spiegel.pruefung_quote - 0.0).abs() < 1e-9);

        // Completely empty.
        let leer = kalibrierung_spiegel(&[], &[]);
        assert_eq!(leer.einordnung, KalibrierungEinordnung::ZuWenigDaten);
        assert_eq!(leer.reviews, 0);
        assert_eq!(leer.pruefungen, 0);
        assert!((leer.abweichung - 0.0).abs() < 1e-9);
    }

    #[test]
    fn kalibrierung_ignoriert_korrigierte_eintipp_fehler() {
        let mut falsch = review_event("k1", AGAIN, "2026-11-01T10:00:00+01:00");
        falsch.insert("sitzung".into(), json!("s1"));
        falsch.insert("form".into(), json!("eintippen"));

        let mut korrektur = review_event("k1", GOOD, "2026-11-01T10:00:05+01:00");
        korrektur.insert("sitzung".into(), json!("s1"));
        korrektur.insert("form".into(), json!("eintippen"));
        korrektur.insert("korrektur".into(), json!(true));

        let mut reviews = vec![falsch, korrektur];
        for i in 2..=5 {
            reviews.push(review_event(
                &format!("k{i}"),
                GOOD,
                "2026-11-01T10:01:00+01:00",
            ));
        }
        // Invalid event should also be ignored.
        let mut kaputt = Map::new();
        kaputt.insert("art".into(), json!("karte_schlecht"));
        reviews.push(kaputt);

        let spiegel = kalibrierung_spiegel(&reviews, &[auswertung(95.0, 100.0, true)]);
        assert_eq!(spiegel.reviews, 5);
        assert!((spiegel.selbst_quote - 1.0).abs() < 1e-9);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::Passend);
    }
}
