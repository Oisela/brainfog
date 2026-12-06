//! What a subject says about its exam, and what that means for each past exam.
//!
//! Everything here is optional: a subject outside university has no exam, no examiner and no
//! dates, and then none of this exists for it. The values live in `fach.md` (see
//! `docs/format/altpruefung.md`) and are read tolerantly, because they only inform the display:
//! a typo must never hide a subject or an exam.
//!
//! The assessment is never stored. It follows from the exam, the subject and a reference day,
//! so correcting the examiner or adding a date changes it at once.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use serde::Serialize;
use serde_yaml::Value;

use crate::altpruefung::{Art, Pruefung};
use crate::fachformat::{self, Form};
use crate::frontmatter::Document;

/// Allowed values of `formelsammlung.modus`.
pub const MODI: [&str; 4] = ["keine", "gestellt", "eigene", "unklar"];

/// What may be used in the exam (`formelsammlung` in `fach.md`, a name kept from the Lernzentrale
/// so existing subjects and the MCP keep working). Calculators and the like go into `text`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Hilfsmittel.ts"))]
pub struct Hilfsmittel {
    /// One of [`MODI`]; `None` when the file names none or an unknown one.
    pub modus: Option<String>,
    pub text: Option<String>,
}

/// A further exam date (`termine` in `fach.md`). The first date stays `datum`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Termin.ts"))]
pub struct Termin {
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub datum: NaiveDate,
    /// E.g. "2. Antritt".
    pub text: Option<String>,
}

/// The exam details of a subject as the app shows them. Only exists when one of them is set.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FachAngaben.ts"))]
pub struct FachAngaben {
    /// First examiner (`prof`).
    pub prof: Option<String>,
    pub hilfsmittel: Option<Hilfsmittel>,
    /// Sorted by date.
    pub termine: Vec<Termin>,
    /// `None` when not stated (see `docs/format/fach.md`).
    pub taschenrechner: Option<bool>,
    pub form: Option<Form>,
}

/// One-line display text; numbers and lists as in exams (two examiners).
fn text(value: Option<&Value>) -> Option<String> {
    let t = match value? {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        Value::Sequence(items) => items
            .iter()
            .filter_map(|v| text(Some(v)))
            .collect::<Vec<_>>()
            .join(", "),
        _ => return None,
    };
    (!t.is_empty()).then_some(t)
}

pub(crate) fn tag(value: Option<&Value>) -> Option<NaiveDate> {
    let t = text(value)?;
    NaiveDate::parse_from_str(t.get(..10).unwrap_or(&t), "%Y-%m-%d").ok()
}

fn hilfsmittel(doc: &Document) -> Option<Hilfsmittel> {
    let h = match doc.meta.get("formelsammlung")? {
        Value::Mapping(m) => Hilfsmittel {
            modus: text(m.get("modus")).filter(|x| MODI.contains(&x.as_str())),
            text: text(m.get("text")),
        },
        // Written by hand as plain text: the words are still worth showing.
        other => Hilfsmittel {
            modus: None,
            text: text(Some(other)),
        },
    };
    (h.modus.is_some() || h.text.is_some()).then_some(h)
}

fn termine(doc: &Document) -> Vec<Termin> {
    let Some(Value::Sequence(items)) = doc.meta.get("termine") else {
        return Vec::new();
    };
    let mut out: Vec<Termin> = items
        .iter()
        .filter_map(|v| match v {
            Value::Mapping(m) => Some(Termin {
                datum: tag(m.get("datum"))?,
                text: text(m.get("text")),
            }),
            other => Some(Termin {
                datum: tag(Some(other))?,
                text: None,
            }),
        })
        .collect();
    out.sort_by_key(|t| t.datum);
    out
}

/// The exam date that counts on `heute`: the next of `datum` and `termine` still ahead, else the
/// last one that passed. The one place that picks it, so countdown, plan and order agree.
pub fn naechster_termin(
    datum: Option<NaiveDate>,
    termine: &[Termin],
    heute: NaiveDate,
) -> Option<NaiveDate> {
    let alle = datum.into_iter().chain(termine.iter().map(|t| t.datum));
    alle.clone()
        .filter(|d| *d >= heute)
        .min()
        .or_else(|| alle.max())
}

/// The exam details of a subject, `None` if it states none of them.
pub fn lies(doc: &Document) -> Option<FachAngaben> {
    let a = FachAngaben {
        prof: text(doc.meta.get("prof")),
        hilfsmittel: hilfsmittel(doc),
        termine: termine(doc),
        taschenrechner: fachformat::taschenrechner(doc),
        form: fachformat::form(doc),
    };
    (a != FachAngaben::default()).then_some(a)
}

/// How past exams count (`gewichtung` in `fach.md`), with the defaults of the Lernzentrale.
#[derive(Debug, Clone, PartialEq)]
pub struct Gewichtung {
    /// Weight per examiner, names in lower case.
    pub profs: BTreeMap<String, f64>,
    /// For an exam whose examiner has no weight (`profs.unbekannt`).
    pub unbekannt: f64,
    /// Years after which an exam counts half.
    pub halbwert: f64,
    /// Flat weight of exercise sheets.
    pub uebung: f64,
}

impl Default for Gewichtung {
    fn default() -> Self {
        Gewichtung {
            profs: BTreeMap::new(),
            unbekannt: 0.4,
            halbwert: 2.0,
            uebung: 0.5,
        }
    }
}

fn gewicht_wert(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|w| w.is_finite() && *w >= 0.0)
}

/// The weighting of a subject. Unusable values keep their default.
pub fn gewichtung(doc: &Document) -> Gewichtung {
    let mut g = Gewichtung::default();
    let Some(Value::Mapping(m)) = doc.meta.get("gewichtung") else {
        return g;
    };
    if let Some(h) = gewicht_wert(m.get("halbwert")).filter(|h| *h > 0.0) {
        g.halbwert = h;
    }
    if let Some(u) = gewicht_wert(m.get("uebung")) {
        g.uebung = u;
    }
    if let Some(Value::Mapping(profs)) = m.get("profs") {
        for (name, wert) in profs {
            let (Some(name), Some(w)) = (name.as_str(), gewicht_wert(Some(wert))) else {
                continue;
            };
            match name.trim().to_lowercase().as_str() {
                "" => {}
                "unbekannt" => g.unbekannt = w,
                n => {
                    g.profs.insert(n.to_string(), w);
                }
            }
        }
    }
    g
}

/// Whose exam it is, measured against the current examiner of the subject.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ProfStand.ts"))]
pub enum ProfStand {
    Aktuell,
    Anderer,
    /// The exam names no examiner.
    OhneAngabe,
    /// The subject names no current examiner, so nothing can be compared.
    AktuellFehlt,
}

/// How far a past exam can be trusted for the coming one.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Einschaetzung.ts"))]
pub struct Einschaetzung {
    pub prof: ProfStand,
    pub aktueller_prof: Option<String>,
    /// Years before the reference day; `None` without a date, which is said, never guessed.
    pub alter_jahre: Option<f64>,
    /// `gewicht(prof) · 0.5^(alter / halbwert)`; `None` when it would rest on a guess.
    pub gewicht: Option<f64>,
}

/// Names of an examiner field ("Beispiel, Muster", "Beispiel und Muster"), in lower case.
fn namen(feld: &str) -> Vec<String> {
    feld.split([',', ';', '/', '&'])
        .flat_map(|t| t.split(" und "))
        .map(|t| t.trim().to_lowercase())
        .filter(|t| !t.is_empty())
        .collect()
}

/// The yardstick of one subject on one day.
#[derive(Debug, Clone, PartialEq)]
pub struct Massstab {
    pub aktueller_prof: Option<String>,
    pub gewichtung: Gewichtung,
    /// The subject's next exam date, else today: age counts towards the exam it prepares for.
    pub stichtag: NaiveDate,
}

impl Massstab {
    pub fn aus_fach(doc: &Document, heute: NaiveDate) -> Massstab {
        Massstab {
            aktueller_prof: text(doc.meta.get("prof")),
            gewichtung: gewichtung(doc),
            stichtag: naechster_termin(tag(doc.meta.get("datum")), &termine(doc), heute)
                .unwrap_or(heute),
        }
    }

    pub fn einschaetzen(&self, p: &Pruefung) -> Einschaetzung {
        let von = p.prof.as_deref().map(namen).unwrap_or_default();
        let aktuell = self
            .aktueller_prof
            .as_deref()
            .map(namen)
            .unwrap_or_default();
        let prof = if von.is_empty() {
            ProfStand::OhneAngabe
        } else if aktuell.is_empty() {
            ProfStand::AktuellFehlt
        } else if von.iter().any(|n| aktuell.contains(n)) {
            ProfStand::Aktuell
        } else {
            ProfStand::Anderer
        };
        let alter_jahre = p
            .datum
            .map(|d| (self.stichtag - d).num_days().max(0) as f64 / 365.25);
        Einschaetzung {
            prof,
            aktueller_prof: self.aktueller_prof.clone(),
            alter_jahre,
            gewicht: self.gewicht(p, &von, prof, alter_jahre),
        }
    }

    fn gewicht(
        &self,
        p: &Pruefung,
        von: &[String],
        prof: ProfStand,
        alter_jahre: Option<f64>,
    ) -> Option<f64> {
        let g = &self.gewichtung;
        if p.art == Art::Uebung {
            return Some(g.uebung);
        }
        Some(self.fuer_prof(von, prof)? * 0.5f64.powf(alter_jahre? / g.halbwert))
    }

    fn fuer_prof(&self, von: &[String], prof: ProfStand) -> Option<f64> {
        let g = &self.gewichtung;
        let genannt = von
            .iter()
            .filter_map(|n| g.profs.get(n).copied())
            .reduce(f64::max);
        match (genannt, prof) {
            (Some(w), _) => Some(w),
            (None, ProfStand::Aktuell) => Some(1.0),
            (None, ProfStand::Anderer | ProfStand::OhneAngabe) => Some(g.unbekannt),
            (None, ProfStand::AktuellFehlt) => None,
        }
    }

    /// The weight of an exam when a number is needed anyway, for sorting topics. Where
    /// `einschaetzen` says nothing, this assumes: an unknown examiner counts as `unbekannt`, an
    /// undated exam as one half-life old. The flag says so, and it must reach the learner.
    pub fn gewicht_mit_annahme(&self, p: &Pruefung) -> (f64, bool) {
        let e = self.einschaetzen(p);
        if let Some(g) = e.gewicht {
            return (g, false);
        }
        let von = p.prof.as_deref().map(namen).unwrap_or_default();
        let fuer_prof = self
            .fuer_prof(&von, e.prof)
            .unwrap_or(self.gewichtung.unbekannt);
        let alter = e.alter_jahre.map_or(1.0, |a| a / self.gewichtung.halbwert);
        (fuer_prof * 0.5f64.powf(alter), true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter;

    fn fach(extra: &str) -> Document {
        frontmatter::parse(&format!("---\nid: F\ntyp: fach\ntitel: X\n{extra}---\n")).unwrap()
    }

    fn pruefung(art: &str, datum: Option<&str>, prof: Option<&str>) -> Pruefung {
        let mut text = format!(
            "---\nid: 01M63GBT56G637ZN7Z7N0XAC5X\ntyp: pruefung\nschema: 1\ntitel: P\nart: {art}\n"
        );
        if let Some(d) = datum {
            text.push_str(&format!("datum: {d}\n"));
        }
        if let Some(p) = prof {
            text.push_str(&format!("prof: {p}\n"));
        }
        text.push_str("---\n");
        Pruefung::from_document(&frontmatter::parse(&text).unwrap()).unwrap()
    }

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn a_subject_without_exam_has_no_details_at_all() {
        assert_eq!(lies(&fach("kurz: Yoga\n")), None);
    }

    #[test]
    fn details_are_read_tolerantly_and_dates_sorted() {
        let a = lies(&fach(
            "prof: Beispiel\nformelsammlung: {modus: eigene, text: 'A4 handschriftlich, Taschenrechner'}\ntermine:\n- {datum: 2027-02-05, text: 3. Antritt}\n- 2027-01-20\n- kein Datum\n- {text: ohne}\n",
        ))
        .unwrap();
        assert_eq!(a.prof.as_deref(), Some("Beispiel"));
        let h = a.hilfsmittel.unwrap();
        assert_eq!(h.modus.as_deref(), Some("eigene"));
        assert_eq!(
            h.text.as_deref(),
            Some("A4 handschriftlich, Taschenrechner")
        );
        assert_eq!(a.termine.len(), 2);
        assert_eq!(a.termine[0].datum, tag("2027-01-20"));
        assert_eq!(a.termine[1].text.as_deref(), Some("3. Antritt"));
    }

    #[test]
    fn plain_text_aids_and_unknown_modes_keep_their_words() {
        let a = lies(&fach("formelsammlung: A4-Zettel\n")).unwrap();
        assert_eq!(a.hilfsmittel.unwrap().text.as_deref(), Some("A4-Zettel"));
        let a = lies(&fach("formelsammlung: {modus: alles, text: Buch}\n")).unwrap();
        assert_eq!(a.hilfsmittel.unwrap().modus, None);
        assert_eq!(lies(&fach("formelsammlung: {modus: alles}\n")), None);
    }

    #[test]
    fn the_weighting_of_the_lernzentrale_reads_as_it_is() {
        let g = gewichtung(&fach(
            "gewichtung:\n  halbwert: 3\n  uebung: 0.2\n  profs:\n    Hiesmayr: 0.25\n    Steinacker: 1\n    unbekannt: 0.1\n",
        ));
        assert_eq!(g.halbwert, 3.0);
        assert_eq!(g.uebung, 0.2);
        assert_eq!(g.unbekannt, 0.1);
        assert_eq!(g.profs.get("hiesmayr"), Some(&0.25));

        let schlecht = gewichtung(&fach("gewichtung: {halbwert: 0, uebung: viel}\n"));
        assert_eq!(schlecht, Gewichtung::default());
        assert_eq!(
            gewichtung(&fach("gewichtung: frei\n")),
            Gewichtung::default()
        );
    }

    #[test]
    fn an_exam_of_the_current_examiner_counts_fully_and_fades_with_age() {
        let m = Massstab::aus_fach(
            &fach("prof: Beispiel\ndatum: 2026-11-13\n"),
            tag("2026-01-01"),
        );
        let e = m.einschaetzen(&pruefung("pruefung", Some("2024-11-13"), Some("Beispiel")));
        assert_eq!(e.prof, ProfStand::Aktuell);
        assert_eq!(e.aktueller_prof.as_deref(), Some("Beispiel"));
        assert!((e.alter_jahre.unwrap() - 2.0).abs() < 0.01);
        assert!((e.gewicht.unwrap() - 0.5).abs() < 0.01);
    }

    #[test]
    fn age_counts_towards_the_next_exam_date_not_a_past_one() {
        let m = Massstab::aus_fach(
            &fach("datum: 2026-11-20\ntermine: [2027-01-30, 2026-12-11]\n"),
            tag("2026-11-30"),
        );
        assert_eq!(m.stichtag, tag("2026-12-11"));
    }

    #[test]
    fn age_counts_from_today_without_an_exam_date_and_never_goes_negative() {
        let m = Massstab::aus_fach(&fach("prof: Beispiel\n"), tag("2026-03-07"));
        let e = m.einschaetzen(&pruefung("pruefung", Some("2025-03-07"), Some("Beispiel")));
        assert!((e.alter_jahre.unwrap() - 1.0).abs() < 0.01);
        let e = m.einschaetzen(&pruefung("pruefung", Some("2027-01-01"), Some("Beispiel")));
        assert_eq!(e.alter_jahre, Some(0.0));
        assert_eq!(e.gewicht, Some(1.0));
    }

    #[test]
    fn another_examiner_counts_little_and_named_weights_win() {
        let m = Massstab::aus_fach(
            &fach("prof: Steinacker\ndatum: 2027-01-27\ngewichtung: {profs: {Hiesmayr: 0.1}}\n"),
            tag("2026-01-01"),
        );
        let e = m.einschaetzen(&pruefung("pruefung", Some("2027-01-27"), Some("Hiesmayr")));
        assert_eq!(e.prof, ProfStand::Anderer);
        assert_eq!(e.gewicht, Some(0.1));
        let e = m.einschaetzen(&pruefung("pruefung", Some("2027-01-27"), Some("Mayer")));
        assert_eq!(e.prof, ProfStand::Anderer);
        assert_eq!(e.gewicht, Some(0.4));
    }

    #[test]
    fn two_examiners_match_by_any_name_ignoring_case() {
        let m = Massstab::aus_fach(&fach("prof: beispiel\n"), tag("2026-01-01"));
        let e = m.einschaetzen(&pruefung("pruefung", None, Some("Muster und Beispiel")));
        assert_eq!(e.prof, ProfStand::Aktuell);
    }

    #[test]
    fn a_missing_date_is_said_instead_of_guessed() {
        let m = Massstab::aus_fach(&fach("prof: Beispiel\n"), tag("2026-01-01"));
        let e = m.einschaetzen(&pruefung("pruefung", None, Some("Beispiel")));
        assert_eq!(e.prof, ProfStand::Aktuell);
        assert_eq!(e.alter_jahre, None);
        assert_eq!(e.gewicht, None);
    }

    #[test]
    fn without_a_current_examiner_nothing_is_compared() {
        let m = Massstab::aus_fach(&fach(""), tag("2026-01-01"));
        let e = m.einschaetzen(&pruefung("pruefung", Some("2025-01-01"), Some("Beispiel")));
        assert_eq!(e.prof, ProfStand::AktuellFehlt);
        assert_eq!(e.gewicht, None);
        let e = m.einschaetzen(&pruefung("pruefung", Some("2025-01-01"), None));
        assert_eq!(e.prof, ProfStand::OhneAngabe);
    }

    #[test]
    fn a_number_for_sorting_says_when_it_rests_on_an_assumption() {
        let m = Massstab::aus_fach(&fach("prof: Beispiel\n"), tag("2026-01-01"));
        let (g, annahme) = m.gewicht_mit_annahme(&pruefung("uebung", None, None));
        assert_eq!((g, annahme), (0.5, false));
        let (g, annahme) = m.gewicht_mit_annahme(&pruefung("pruefung", None, Some("Beispiel")));
        assert_eq!((g, annahme), (0.5, true));

        let ohne_prof = Massstab::aus_fach(&fach(""), tag("2026-01-01"));
        let (g, annahme) =
            ohne_prof.gewicht_mit_annahme(&pruefung("pruefung", Some("2026-01-01"), Some("X")));
        assert_eq!((g, annahme), (0.4, true));
    }

    #[test]
    fn exercise_sheets_have_their_flat_weight() {
        let m = Massstab::aus_fach(&fach("prof: Beispiel\n"), tag("2026-01-01"));
        let e = m.einschaetzen(&pruefung("uebung", None, None));
        assert_eq!(e.gewicht, Some(0.5));
    }
}
