//! Checkpoints (idea-units) for card self-grading and calibration mirror against mock exams.
//!
//! Pure core functions without changing card file formats (`docs/FORMAT.md`) or UI.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{review_von, FORM_EINTIPPEN};
use crate::error::Result;
use crate::fsrs::{AGAIN, EASY, GOOD, HARD};
use crate::log::Event;
use crate::objekte::{self, Typ};
use crate::zuruecksetzen::{self, Sicht};
use crate::{altpruefung, probepruefung, Vault};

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
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Rueckseitenpunkt.ts"))]
pub struct Rueckseitenpunkt {
    pub text: String,
    pub erfuellt: bool,
    /// Missing a required checkpoint forces [`AGAIN`].
    pub pflicht: bool,
    /// Relative weight; non-positive or non-finite values default to `1.0`.
    pub gewicht: f64,
}

impl Rueckseitenpunkt {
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
pub fn notenvorschlag_aus_pruefpunkten(punkte: &[Rueckseitenpunkt], souveraen: bool) -> Option<u8> {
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
/// without changing the card file format. All parsed checkpoints start unchecked (`erfuellt: false`)
/// so the learner must explicitly tick them off.
pub fn pruefpunkte_aus_text(text: &str) -> Vec<Rueckseitenpunkt> {
    text.lines()
        .filter_map(|zeile| {
            let z = zeile.trim_start();
            let rest = [
                "- [x] ", "- [X] ", "* [x] ", "* [X] ", "- [ ] ", "* [ ] ", "- ", "* ",
            ]
            .into_iter()
            .find_map(|prefix| z.strip_prefix(prefix).map(str::trim))?;
            (!rest.is_empty()).then(|| Rueckseitenpunkt::neu(rest, false))
        })
        .collect()
}

/// Classification of self-grading vs. mock-exam accuracy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KalibrierungEinordnung.ts"))]
pub enum KalibrierungEinordnung {
    Ueberschaetzt,
    Passend,
    Unterschaetzt,
    ZuWenigDaten,
}

/// Comparison of historical card self-grading against completed mock-exam scores.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KalibrierungsSpiegel.ts"))]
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
///
/// Reviews graded automatically by the app (multiple choice with `gewaehlt`/`richtig` and typed
/// answers with `form: eintippen`) are excluded so only genuine self-grading is measured.
pub fn kalibrierung_spiegel(
    reviews: &[Event],
    auswertungen: &[probepruefung::Auswertung],
) -> KalibrierungsSpiegel {
    let mut anzahl_reviews = 0usize;
    let mut bestanden = 0usize;
    for e in reviews {
        let Some((_, note, _)) = review_von(e) else {
            continue;
        };
        let mc = e.contains_key("gewaehlt") || e.contains_key("richtig");
        let eintippen = e.get("form").and_then(Value::as_str) == Some(FORM_EINTIPPEN);
        if mc || eintippen {
            continue;
        }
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

/// Computes the calibration mirror for a vault from `reviews/`, `sitzungen/`, and mock exams.
///
/// Uses [`Sicht::Lernstand`] for both logs so a progress reset stays consistent across cards and
/// mock exams. Unreadable exam folders are skipped, matching `gehirn::lernstand`.
pub fn kalibrierung_im_vault(vault: &Vault) -> Result<KalibrierungsSpiegel> {
    let reviews = super::reviews(vault)?;
    let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?;
    let proben = probepruefung::probe_ids(&sitzungen.events);
    if proben.is_empty() {
        return Ok(kalibrierung_spiegel(&reviews.events, &[]));
    }
    let mut pruefungen = Vec::new();
    for f in objekte::list(vault, Typ::Fach)?.0 {
        if let Some((p, _)) = f.path.parent().and_then(|o| altpruefung::lade_fach(o).ok()) {
            pruefungen.extend(p);
        }
    }
    let auswertungen: Vec<probepruefung::Auswertung> = proben
        .into_iter()
        .filter_map(|(probe, pruefung, _)| {
            let p = pruefungen.iter().find(|p| p.id == pruefung)?;
            probepruefung::auswerten(&sitzungen.events, probe, p).ok()
        })
        .collect();
    Ok(kalibrierung_spiegel(&reviews.events, &auswertungen))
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
            Rueckseitenpunkt::neu("Formel exakt", false),
            Rueckseitenpunkt::neu("Gültigkeitsbereich", false),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, false), Some(AGAIN));
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, true), Some(AGAIN));
    }

    #[test]
    fn notenvorschlag_pflichtpunkt_verfehlt_erzwingt_again() {
        let punkte = vec![
            Rueckseitenpunkt::pflicht("Formel exakt", false),
            Rueckseitenpunkt::neu("Gültigkeitsbereich", true),
            Rueckseitenpunkt::neu("Größen definiert", true),
            Rueckseitenpunkt::neu("Einheiten genannt", true),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, true), Some(AGAIN));
    }

    #[test]
    fn notenvorschlag_teilweise_erfuellt_gibt_hard() {
        let punkte = vec![
            Rueckseitenpunkt::neu("Formel exakt", true),
            Rueckseitenpunkt::neu("Gültigkeitsbereich", false),
            Rueckseitenpunkt::neu("Größen definiert", false),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, false), Some(HARD));
        assert_eq!(notenvorschlag_aus_pruefpunkten(&punkte, true), Some(HARD));
    }

    #[test]
    fn notenvorschlag_schwelle_gut_und_randwerte() {
        // 3/4 = 0.75 -> GOOD even when souveraen is true (not all fulfilled).
        let drei_von_vier = vec![
            Rueckseitenpunkt::pflicht("Formel exakt", true),
            Rueckseitenpunkt::neu("Gültigkeitsbereich", true),
            Rueckseitenpunkt::neu("Größen definiert", true),
            Rueckseitenpunkt::neu("Grenzfall", false),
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
            Rueckseitenpunkt::neu("A", true),
            Rueckseitenpunkt::neu("B", true),
            Rueckseitenpunkt::neu("C", false),
        ];
        assert_eq!(
            notenvorschlag_aus_pruefpunkten(&zwei_von_drei, false),
            Some(HARD)
        );
    }

    #[test]
    fn notenvorschlag_alle_erfuellt_gut_oder_leicht() {
        let alle = vec![
            Rueckseitenpunkt::pflicht("Formel exakt", true),
            Rueckseitenpunkt::neu("Gültigkeitsbereich", true),
        ];
        assert_eq!(notenvorschlag_aus_pruefpunkten(&alle, false), Some(GOOD));
        assert_eq!(notenvorschlag_aus_pruefpunkten(&alle, true), Some(EASY));
    }

    #[test]
    fn notenvorschlag_beruecksichtigt_gewichtung_und_sichert_ungueltige_gewichte() {
        let gewichtet = vec![
            Rueckseitenpunkt {
                text: "Kernformel".into(),
                erfuellt: true,
                pflicht: false,
                gewicht: 3.0,
            },
            Rueckseitenpunkt {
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
            Rueckseitenpunkt {
                text: "A".into(),
                erfuellt: true,
                pflicht: false,
                gewicht: f64::NAN,
            },
            Rueckseitenpunkt {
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
                Rueckseitenpunkt::neu("Formel exakt?", false),
                Rueckseitenpunkt::neu("Gültigkeitsbereich genannt?", false),
                Rueckseitenpunkt::neu("Größen definiert?", false),
                Rueckseitenpunkt::neu("Vorzeichen geprüft", false),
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
    fn kalibrierung_ignoriert_mc_und_eintippen() {
        // Mostly MC (9/10 GOOD) against 60% mock exam must NOT report Ueberschaetzt:
        // MC is graded by the app, not self-graded.
        let mut nur_mc = Vec::new();
        for i in 0..10 {
            let mut mc = review_event(
                &format!("mc{i}"),
                if i < 9 { GOOD } else { AGAIN },
                "2026-11-01T10:00:00+01:00",
            );
            mc.insert("gewaehlt".into(), json!([0]));
            mc.insert("richtig".into(), json!(i < 9));
            nur_mc.push(mc);
        }
        let spiegel_mc = kalibrierung_spiegel(&nur_mc, &[auswertung(60.0, 100.0, true)]);
        assert_eq!(spiegel_mc.reviews, 0);
        assert_eq!(spiegel_mc.einordnung, KalibrierungEinordnung::ZuWenigDaten);

        // Mixed stream: MC (gewaehlt / richtig), typed (including korrektur), and invalid events
        // are skipped; only genuine self-graded reviews (plain and luecke) count.
        let mut gemischt = nur_mc;
        let mut nur_gewaehlt = review_event("mc_a", GOOD, "2026-11-01T10:00:01+01:00");
        nur_gewaehlt.insert("gewaehlt".into(), json!([1]));
        gemischt.push(nur_gewaehlt);

        let mut nur_richtig = review_event("mc_b", GOOD, "2026-11-01T10:00:02+01:00");
        nur_richtig.insert("richtig".into(), json!(true));
        gemischt.push(nur_richtig);

        let mut eintippen_falsch = review_event("t1", AGAIN, "2026-11-01T10:00:03+01:00");
        eintippen_falsch.insert("form".into(), json!(FORM_EINTIPPEN));
        gemischt.push(eintippen_falsch);

        let mut eintippen_korrektur = review_event("t1", GOOD, "2026-11-01T10:00:04+01:00");
        eintippen_korrektur.insert("form".into(), json!(FORM_EINTIPPEN));
        eintippen_korrektur.insert("korrektur".into(), json!(true));
        gemischt.push(eintippen_korrektur);

        let mut kaputt = Map::new();
        kaputt.insert("art".into(), json!("karte_schlecht"));
        gemischt.push(kaputt);

        // 5 self-graded reviews: 3 GOOD (including one luecke), 2 HARD -> 0.60, matches 60% exam.
        let mut luecke = review_event("k1", GOOD, "2026-11-01T10:01:00+01:00");
        luecke.insert("form".into(), json!(super::super::FORM_LUECKE));
        gemischt.push(luecke);
        gemischt.push(review_event("k2", GOOD, "2026-11-01T10:01:01+01:00"));
        gemischt.push(review_event("k3", GOOD, "2026-11-01T10:01:02+01:00"));
        gemischt.push(review_event("k4", HARD, "2026-11-01T10:01:03+01:00"));
        gemischt.push(review_event("k5", HARD, "2026-11-01T10:01:04+01:00"));

        let spiegel = kalibrierung_spiegel(&gemischt, &[auswertung(60.0, 100.0, true)]);
        assert_eq!(spiegel.reviews, 5);
        assert!((spiegel.selbst_quote - 0.6).abs() < 1e-9);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::Passend);
    }

    #[test]
    fn kalibrierung_im_vault_leerer_vault_ist_zu_wenig_daten() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let spiegel = kalibrierung_im_vault(&vault).unwrap();
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::ZuWenigDaten);
        assert_eq!(spiegel.reviews, 0);
        assert_eq!(spiegel.pruefungen, 0);
        assert!((spiegel.selbst_quote - 0.0).abs() < 1e-9);
        assert!((spiegel.pruefung_quote - 0.0).abs() < 1e-9);
        assert!((spiegel.abweichung - 0.0).abs() < 1e-9);
    }

    #[test]
    fn kalibrierung_im_vault_vergleicht_reviews_mit_abgegebener_probe() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Mechanik", None).unwrap();
        let pruefungen_dir = fach.path.parent().unwrap().join("pruefungen");
        std::fs::create_dir_all(&pruefungen_dir).unwrap();

        let schreibe_pruefung = |name: &str| {
            let id = Id::new();
            let text = format!(
                "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {name}\nart: pruefung\ndatum: 2026-06-01\nteilaufgaben:\n  - {{nr: '1', punkte: 10}}\n---\n"
            );
            std::fs::write(pruefungen_dir.join(format!("{name}.md")), text).unwrap();
            altpruefung::lade_fach(fach.path.parent().unwrap())
                .unwrap()
                .0
                .into_iter()
                .find(|p| p.id == id)
                .unwrap()
        };

        let abgegeben = schreibe_pruefung("abgegeben");
        let offen = schreibe_pruefung("offen");

        let probe_fertig = probepruefung::starte(&vault, &abgegeben, Some(60)).unwrap();
        probepruefung::gib_ab(&vault, probe_fertig).unwrap();
        probepruefung::korrigiere(&vault, probe_fertig, &abgegeben, "1", 5.0, None, None).unwrap();

        // An unhanded-in mock exam must be ignored.
        let _probe_offen = probepruefung::starte(&vault, &offen, Some(60)).unwrap();

        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-11-01T10:00:00+01:00").unwrap();
        for i in 0..5 {
            super::super::anhaengen(
                &vault,
                jetzt,
                serde_json::json!({
                    "art": "review",
                    "karte": format!("k{i}"),
                    "note": GOOD,
                }),
            )
            .unwrap();
        }
        // MC review must be excluded from self-grading calibration.
        super::super::anhaengen(
            &vault,
            jetzt,
            serde_json::json!({
                "art": "review",
                "karte": "mc1",
                "note": AGAIN,
                "gewaehlt": [0],
                "richtig": false,
            }),
        )
        .unwrap();

        let spiegel = kalibrierung_im_vault(&vault).unwrap();
        assert_eq!(spiegel.reviews, 5);
        assert_eq!(spiegel.pruefungen, 1);
        assert!((spiegel.selbst_quote - 1.0).abs() < 1e-9);
        assert!((spiegel.pruefung_quote - 0.5).abs() < 1e-9);
        assert!((spiegel.abweichung - 0.5).abs() < 1e-9);
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::Ueberschaetzt);
    }
}
