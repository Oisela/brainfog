//! A sheet the tutor read, before anyone decided anything. What the model hands in goes through
//! here: subject against real IDs, deadlines through the same check as a sheet by hand, topics
//! against the topics of that subject. The preview shows neither topics nor hints, and a part
//! keeps a title only if that title stands on the sheet: a title of the model's own could name the
//! method. Nothing here writes; one click writes through [`super::blatt_schreiben`].

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{blaetter, eine_zeile, pruefe_fristen, BlattEingabe, TeilEingabe};
use crate::error::Result;
use crate::objekte::{self, Typ};
use crate::uebersicht;
use crate::Vault;

use chrono::NaiveDate;

/// More than this is no sheet.
const MAX_TEILE: usize = 60;
const MAX_TITEL: usize = 120;

/// A subject to pick in the preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattFachWahl.ts"))]
pub struct BlattFachWahl {
    pub id: String,
    pub titel: String,
}

/// One part as the preview shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorschauTeil.ts"))]
pub struct VorschauTeil {
    pub nr: String,
    pub titel: Option<String>,
    pub abgabe: Option<String>,
    pub abgabe_ab: Option<String>,
}

/// What the learner sees before the one click. Only what is on the sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattVorschau.ts"))]
pub struct BlattVorschau {
    /// `None`: the code found no subject with that name, the learner picks one.
    pub fach: Option<String>,
    pub titel: Option<String>,
    pub abgabe: Option<String>,
    pub abgabe_ab: Option<String>,
    pub teile: Vec<VorschauTeil>,
    /// What the code could not fill: `fach`, `titel`. A deadline may stay empty.
    pub fehlt: Vec<String>,
    /// A sheet of that name is there already: the click changes it instead of adding a second.
    pub bestehend: Option<String>,
    pub faecher: Vec<BlattFachWahl>,
    /// What was left out, in a sentence each.
    pub hinweise: Vec<String>,
}

/// Preview plus what stays hidden until the first attempt.
#[derive(Debug, Clone, PartialEq)]
pub struct BlattPlan {
    pub vorschau: BlattVorschau,
    /// Topics by the number of the part, already checked.
    themen: Vec<(String, Vec<String>)>,
}

/// What the learner may correct in the preview. Empty text is no deadline.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattWahl.ts"))]
pub struct BlattWahl {
    pub fach: String,
    pub titel: String,
    pub abgabe: String,
    pub abgabe_ab: String,
}

/// One line, or the empty string for text that is no title.
fn zeile(wert: Option<&Value>, max: usize) -> Option<String> {
    let t = wert?.as_str()?.trim();
    let t = eine_zeile(t, "Text").ok()?;
    (!t.is_empty() && t.chars().count() <= max).then_some(t)
}

fn frist(wert: Option<&Value>, name: &str, hinweise: &mut Vec<String>) -> Option<String> {
    let t = zeile(wert, 40)?;
    if pruefe_fristen(Some(&t), None).is_err() {
        hinweise.push(format!("{name} „{t}“ ließ sich nicht lesen."));
        return None;
    }
    Some(t)
}

fn fenster(
    ab: Option<String>,
    bis: Option<String>,
    hinweise: &mut Vec<String>,
) -> (Option<String>, Option<String>) {
    if pruefe_fristen(bis.as_deref(), ab.as_deref()).is_err() {
        hinweise.push("Das Zeitfenster endet vor seinem Beginn, „möglich ab“ fällt weg.".into());
        return (None, bis);
    }
    (ab, bis)
}

/// ID, short name or exact title: the model has to name a subject that exists.
fn fach_finden(faecher: &[(String, String, Option<String>)], text: &str) -> Option<String> {
    let t = text.trim().to_lowercase();
    faecher
        .iter()
        .find(|(id, titel, kurz)| {
            id.to_lowercase() == t
                || titel.to_lowercase() == t
                || kurz.as_deref().is_some_and(|k| k.to_lowercase() == t)
        })
        .map(|(id, _, _)| id.clone())
}

fn ohne_raum(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn themen_von(vault: &Vault, fach: &str) -> Result<Vec<String>> {
    let (liste, _) = objekte::list(vault, Typ::Thema)?;
    Ok(liste
        .iter()
        .filter(|o| o.doc.get_str("fach") == Some(fach))
        .filter_map(|o| o.id().map(|i| i.to_string()))
        .collect())
}

/// The tool input as a plan. `quelltext` is the text of the sheet, `None` for a photo.
pub fn plan(
    vault: &Vault,
    eingabe: &Value,
    quelltext: Option<&str>,
    heute: NaiveDate,
) -> Result<BlattPlan> {
    let zeilen = uebersicht::faecher(vault, heute)?.faecher;
    let namen: Vec<(String, String, Option<String>)> = zeilen
        .iter()
        .map(|f| (f.id.clone(), f.titel.clone(), f.kurz.clone()))
        .collect();
    let mut hinweise = Vec::new();
    let fach = eingabe["fach"]
        .as_str()
        .and_then(|f| fach_finden(&namen, f));
    if eingabe["fach"].is_string() && fach.is_none() {
        hinweise.push("Das Fach gibt es so nicht, wähle es aus.".to_string());
    }
    let titel = zeile(eingabe.get("titel"), MAX_TITEL);
    let abgabe = frist(eingabe.get("abgabe"), "Die Abgabe", &mut hinweise);
    let ab = frist(eingabe.get("abgabe_ab"), "„Möglich ab“", &mut hinweise);
    let (abgabe_ab, abgabe) = fenster(ab, abgabe, &mut hinweise);

    let erlaubt = match &fach {
        Some(f) => themen_von(vault, f)?,
        None => Vec::new(),
    };
    let blatt_text = quelltext.map(ohne_raum);
    let mut teile: Vec<VorschauTeil> = Vec::new();
    let mut themen = Vec::new();
    let liste = eingabe["teilaufgaben"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for t in liste.iter().take(MAX_TEILE) {
        let Some(nr) = zeile(t.get("nr"), 16) else {
            continue;
        };
        if teile.iter().any(|x| x.nr == nr) {
            continue;
        }
        let name = zeile(t.get("titel"), MAX_TITEL).filter(|n| {
            blatt_text
                .as_deref()
                .is_some_and(|b| b.contains(&ohne_raum(n)))
        });
        let bis = frist(
            t.get("abgabe"),
            &format!("Die Abgabe von {nr}"),
            &mut hinweise,
        );
        let ab = frist(
            t.get("abgabe_ab"),
            &format!("„Möglich ab“ von {nr}"),
            &mut hinweise,
        );
        let (abgabe_ab, abgabe) = fenster(ab, bis, &mut hinweise);
        let gewaehlt: Vec<String> = t["themen"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|i| erlaubt.iter().any(|e| e == i))
            .map(str::to_string)
            .collect();
        themen.push((nr.clone(), gewaehlt));
        teile.push(VorschauTeil {
            nr,
            titel: name,
            abgabe,
            abgabe_ab,
        });
    }
    let bestehend = match (&fach, &titel) {
        (Some(f), Some(t)) => blaetter(vault, f, heute)?
            .into_iter()
            .find(|b| b.titel.trim().eq_ignore_ascii_case(t))
            .map(|b| b.id),
        _ => None,
    };
    let mut fehlt = Vec::new();
    if fach.is_none() {
        fehlt.push("fach".to_string());
    }
    if titel.is_none() {
        fehlt.push("titel".to_string());
    }
    Ok(BlattPlan {
        vorschau: BlattVorschau {
            fach,
            titel,
            abgabe,
            abgabe_ab,
            teile,
            fehlt,
            bestehend,
            faecher: zeilen
                .iter()
                .map(|f| BlattFachWahl {
                    id: f.id.clone(),
                    titel: f.titel.clone(),
                })
                .collect(),
            hinweise,
        },
        themen,
    })
}

impl BlattPlan {
    /// The sheet as it goes to [`super::blatt_schreiben`], after the learner's corrections. The
    /// subject is checked again: this is what the click really says. An existing sheet keeps what
    /// the learner added; only the subject of the preview can reach it.
    pub fn eingabe(&self, wahl: &BlattWahl) -> std::result::Result<BlattEingabe, String> {
        let fach = wahl.fach.trim();
        if !self.vorschau.faecher.iter().any(|f| f.id == fach) {
            return Err("Dieses Fach gibt es nicht.".into());
        }
        let titel = wahl.titel.trim();
        let gleicher_titel = self
            .vorschau
            .titel
            .as_deref()
            .is_some_and(|t| t.trim().to_lowercase() == titel.to_lowercase());
        let id = self
            .vorschau
            .bestehend
            .clone()
            .filter(|_| self.vorschau.fach.as_deref() == Some(fach) && gleicher_titel);
        let teile: Vec<TeilEingabe> = self
            .vorschau
            .teile
            .iter()
            .map(|t| TeilEingabe {
                nr: t.nr.clone(),
                titel: t.titel.clone(),
                abgabe: t.abgabe.clone(),
                abgabe_ab: t.abgabe_ab.clone(),
                themen: self
                    .themen
                    .iter()
                    .find(|(nr, _)| *nr == t.nr)
                    .map(|(_, l)| l.clone())
                    .filter(|l| !l.is_empty()),
                ..TeilEingabe::default()
            })
            .collect();
        // A sheet read again says what it says: what it leaves out stays as it was.
        let neu = id.is_none();
        let frist = |t: &str| {
            let t = t.trim();
            (neu || !t.is_empty()).then(|| t.to_string())
        };
        Ok(BlattEingabe {
            id,
            fach: fach.to_string(),
            titel: Some(wahl.titel.trim().to_string()),
            abgabe: frist(&wahl.abgabe),
            abgabe_ab: frist(&wahl.abgabe_ab),
            link: None,
            teilaufgaben: (neu || !teile.is_empty()).then_some(teile),
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::blatt::blatt_schreiben;
    use crate::Id;

    fn heute() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 11, 1).unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault, String, String) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let fach = Id::new().to_string();
        let thema = Id::new().to_string();
        let ordner = d.path().join("faecher").join(format!("{fach}-optik"));
        std::fs::create_dir_all(ordner.join("themen")).unwrap();
        std::fs::write(
            ordner.join("fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\nkurz: opt\n---\n"),
        )
        .unwrap();
        std::fs::write(
            ordner.join("themen").join(format!("{thema}-linsen.md")),
            format!("---\nid: {thema}\ntyp: thema\nschema: 1\ntitel: Linsen\nfach: {fach}\n---\n"),
        )
        .unwrap();
        (d, v, fach, thema)
    }

    #[test]
    fn a_complete_sheet_needs_no_question() {
        let (_d, v, fach, thema) = vault();
        let e = json!({
            "fach": "opt", "titel": "Blatt 3", "abgabe": "2026-11-06T23:59",
            "teilaufgaben": [{"nr": "1a", "themen": [thema]}, {"nr": "2"}],
        });
        let p = plan(&v, &e, Some("Blatt 3 Aufgabe 1a"), heute()).unwrap();
        assert_eq!(p.vorschau.fach.as_deref(), Some(fach.as_str()));
        assert!(p.vorschau.fehlt.is_empty());
        assert_eq!(p.vorschau.teile.len(), 2);
    }

    #[test]
    fn a_subject_is_checked_against_real_ids() {
        let (_d, v, _, _) = vault();
        let p = plan(&v, &json!({"fach": "Thermodynamik"}), None, heute()).unwrap();
        assert_eq!(p.vorschau.fach, None);
        assert!(p.vorschau.fehlt.contains(&"fach".to_string()));
        assert_eq!(p.vorschau.faecher[0].titel, "Optik");
        let wahl = BlattWahl {
            fach: Id::new().to_string(),
            titel: "Blatt".into(),
            ..BlattWahl::default()
        };
        assert!(p.eingabe(&wahl).is_err());
    }

    #[test]
    fn the_preview_holds_no_method_and_no_foreign_field() {
        let (_d, v, _, thema) = vault();
        let e = json!({
            "fach": "opt", "titel": "Blatt 3",
            "loesung": "Geheime Lösung",
            "teilaufgaben": [{
                "nr": "1", "titel": "Nimm die Linsengleichung", "themen": [thema],
                "hinweise": ["Linsengleichung"], "loesung": "b = 3 cm",
            }],
        });
        let p = plan(&v, &e, Some("Aufgabe 1: Eine dünne Linse"), heute()).unwrap();
        let sichtbar = serde_json::to_string(&p.vorschau).unwrap();
        for wort in ["Linsengleichung", "Geheime", "b = 3 cm", thema.as_str()] {
            assert!(!sichtbar.contains(wort), "{wort} in {sichtbar}");
        }
    }

    #[test]
    fn a_title_stays_only_if_it_stands_on_the_sheet() {
        let (_d, v, _, _) = vault();
        let e = json!({"teilaufgaben": [{"nr": "1", "titel": "Dünne  Linse"}]});
        let auf = plan(&v, &e, Some("1. dünne\nLinse: berechne"), heute()).unwrap();
        assert_eq!(auf.vorschau.teile[0].titel.as_deref(), Some("Dünne  Linse"));
        let foto = plan(&v, &e, None, heute()).unwrap();
        assert_eq!(foto.vorschau.teile[0].titel, None);
    }

    #[test]
    fn deadlines_may_be_missing_and_a_broken_one_is_dropped_with_a_word() {
        let (_d, v, _, _) = vault();
        let e = json!({"fach": "opt", "titel": "B", "abgabe": "nächsten Freitag"});
        let p = plan(&v, &e, None, heute()).unwrap();
        assert_eq!(p.vorschau.abgabe, None);
        assert!(p.vorschau.fehlt.is_empty(), "a deadline may be missing");
        assert_eq!(p.vorschau.hinweise.len(), 1);
        let e = json!({"abgabe": "2026-11-01", "abgabe_ab": "2026-11-05"});
        let p = plan(&v, &e, None, heute()).unwrap();
        assert_eq!(p.vorschau.abgabe_ab, None);
        assert_eq!(p.vorschau.abgabe.as_deref(), Some("2026-11-01"));
    }

    #[test]
    fn topics_stay_hidden_but_reach_the_file_and_foreign_ones_do_not() {
        let (_d, v, fach, thema) = vault();
        let fremd = Id::new().to_string();
        let e = json!({
            "fach": fach, "titel": "Blatt 1",
            "teilaufgaben": [{"nr": "1", "themen": [thema, fremd]}],
        });
        let p = plan(&v, &e, None, heute()).unwrap();
        let wahl = BlattWahl {
            fach: fach.clone(),
            titel: "Blatt 1".into(),
            ..BlattWahl::default()
        };
        let eingabe = p.eingabe(&wahl).unwrap();
        assert_eq!(
            eingabe.teilaufgaben.as_ref().unwrap()[0].themen.as_deref(),
            Some(&[thema.clone()][..])
        );
        let id = blatt_schreiben(&v, &eingabe).unwrap();
        // Written, and still hidden until the first answer.
        let b = &blaetter(&v, &fach, heute()).unwrap()[0];
        assert_eq!(b.id, id);
        assert!(b.teile[0].themen.is_empty());
    }

    #[test]
    fn the_same_sheet_again_changes_the_old_one() {
        let (_d, v, fach, _) = vault();
        let id = blatt_schreiben(
            &v,
            &BlattEingabe {
                fach: fach.clone(),
                titel: Some("Blatt 3".into()),
                ..BlattEingabe::default()
            },
        )
        .unwrap();
        let e = json!({"fach": fach, "titel": "blatt 3", "abgabe": "2026-11-08"});
        let p = plan(&v, &e, None, heute()).unwrap();
        assert_eq!(p.vorschau.bestehend.as_deref(), Some(id.as_str()));
        let wahl = BlattWahl {
            fach: fach.clone(),
            titel: "Blatt 3".into(),
            abgabe: "2026-11-08".into(),
            ..BlattWahl::default()
        };
        assert_eq!(blatt_schreiben(&v, &p.eingabe(&wahl).unwrap()).unwrap(), id);
        assert_eq!(blaetter(&v, &fach, heute()).unwrap().len(), 1);
    }

    #[test]
    fn a_sheet_read_again_keeps_what_it_does_not_say() {
        let (_d, v, fach, _) = vault();
        let id = blatt_schreiben(
            &v,
            &BlattEingabe {
                fach: fach.clone(),
                titel: Some("Blatt 3".into()),
                abgabe: Some("2026-11-06".into()),
                teilaufgaben: Some(vec![TeilEingabe {
                    nr: "1".into(),
                    ..TeilEingabe::default()
                }]),
                ..BlattEingabe::default()
            },
        )
        .unwrap();
        let p = plan(
            &v,
            &json!({"fach": fach, "titel": "Blatt 3"}),
            None,
            heute(),
        )
        .unwrap();
        let wahl = BlattWahl {
            fach: fach.clone(),
            titel: "Blatt 3".into(),
            ..BlattWahl::default()
        };
        assert_eq!(blatt_schreiben(&v, &p.eingabe(&wahl).unwrap()).unwrap(), id);
        let b = &blaetter(&v, &fach, heute()).unwrap()[0];
        assert_eq!(b.abgabe.as_deref(), Some("2026-11-06"));
        assert_eq!(b.teile.len(), 1);
    }

    #[test]
    fn numbers_are_one_line_and_unique() {
        let (_d, v, _, _) = vault();
        let e = json!({"teilaufgaben": [
            {"nr": "1"}, {"nr": "1"}, {"nr": "zwei\nZeilen"}, {"nr": ""}, {"titel": "ohne"},
        ]});
        let p = plan(&v, &e, None, heute()).unwrap();
        assert_eq!(p.vorschau.teile.len(), 1);
    }

    #[test]
    fn changing_the_title_in_preview_creates_a_new_sheet_instead_of_overwriting_existing() {
        let (_d, v, fach, _) = vault();
        let alt_id = blatt_schreiben(
            &v,
            &BlattEingabe {
                fach: fach.clone(),
                titel: Some("Blatt 3".into()),
                ..BlattEingabe::default()
            },
        )
        .unwrap();
        let p = plan(
            &v,
            &json!({"fach": fach, "titel": "Blatt 3"}),
            None,
            heute(),
        )
        .unwrap();
        assert_eq!(p.vorschau.bestehend.as_deref(), Some(alt_id.as_str()));
        let wahl = BlattWahl {
            fach: fach.clone(),
            titel: "Blatt 4".into(),
            ..BlattWahl::default()
        };
        let neu_id = blatt_schreiben(&v, &p.eingabe(&wahl).unwrap()).unwrap();
        assert_ne!(neu_id, alt_id);
        assert_eq!(blaetter(&v, &fach, heute()).unwrap().len(), 2);
    }
}
