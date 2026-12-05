//! Formula with origin and mark (0.8, K3): every formula the tutor writes says where it comes from
//! (`herkunft`) and how the learner should hold it (`marke`). The mark is suggested here from what
//! the subject allows in the exam; the learner changes it with a click. See `docs/format/bretter.md`.

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Map, Value};

use super::block::{FormelHerkunft, FormelMarke};
use super::{abgelehnt, BrettStand, Wahl};
use crate::error::Result;
use crate::log::Event;
use crate::{frontmatter, objekte, Id, Vault};

/// The parts of an element that are one formula each, with their field: the element itself
/// (`formel`, `zeile`) or each line of a `rechnung`.
fn formeln(el: &Map<String, Value>) -> Vec<(String, &Map<String, Value>)> {
    let zeilen = el.get("zeilen").is_some_and(Value::is_array);
    match el.get("art").and_then(Value::as_str) {
        Some("formel") if !zeilen => vec![(String::new(), el)],
        Some("zeile") => vec![(String::new(), el)],
        // The rows of a `formel` (FG1) carry origin and mark each, as the lines of a `rechnung`.
        Some("rechnung" | "formel") => el
            .get("zeilen")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
            .filter_map(|(i, z)| Some((format!(".zeilen[{i}]"), z.as_object()?)))
            .collect(),
        _ => Vec::new(),
    }
}

/// Every formula of tile `kachel` names its origin (code before AI: the tutor named formulas
/// without saying where they come from). Only checked on what the tutor writes, so tiles written
/// before stay.
pub fn pruefe(kachel: &str, el: &Map<String, Value>) -> std::result::Result<(), String> {
    match formeln(el)
        .into_iter()
        .find(|(_, f)| f.get("herkunft").is_none_or(Value::is_null))
    {
        Some((feld, _)) => Err(format!(
            "`{kachel}{feld}`: Jede Formel sagt, woher sie kommt. Setz `herkunft`: die Stelle im \
             Skriptum wie {{\"datei\": \"<ID>\", \"seite\": 41, \"abschnitt\": \"Formel 3.4\"}} \
             (`pdf` statt `datei` ohne feste Kennung) oder \"hergeleitet\", wenn sie hier aus den \
             Zeilen davor folgt."
        )),
        None => Ok(()),
    }
}

/// The mark the program suggests: derived stays derived; a formula from the script goes on the
/// formula sheet only where the subject allows one (`gestellt`, `eigene`), else it is learnt by heart.
pub fn vorschlag(formelsammlung: Option<&str>, h: &FormelHerkunft) -> FormelMarke {
    match h {
        FormelHerkunft::Hergeleitet(_) => FormelMarke::Hergeleitet,
        FormelHerkunft::Quelle(_) if matches!(formelsammlung, Some("gestellt" | "eigene")) => {
            FormelMarke::Formelblatt
        }
        FormelHerkunft::Quelle(_) => FormelMarke::Auswendig,
    }
}

/// `formelsammlung.modus` of the subject of a board, also one still to be made: its `fach`, else
/// that of its topic, else that of its lesson (the lesson's `fach`, else its topic's), else by its
/// Cortex. Lesson and topic boards carry no `fach`.
pub fn formelsammlung(vault: &Vault, wahl: &Wahl) -> Result<Option<String>> {
    let (fach, thema, lektion, cortex) = match wahl {
        Wahl::Da(k) => (&k.fach, &k.thema, &k.lektion, &k.cortex),
        Wahl::Neu { thema, lektion, .. } => (&None, thema, lektion, &None),
    };
    let feld = |id: Option<&str>, k: &str| -> Result<Option<String>> {
        match id.and_then(|i| i.parse::<Id>().ok()) {
            Some(i) => Ok(objekte::find(vault, i)?.and_then(|o| frontmatter::text(&o.doc, k))),
            None => Ok(None),
        }
    };
    let mut id = fach.clone();
    if id.is_none() {
        id = feld(thema.as_deref(), "fach")?;
    }
    if id.is_none() {
        id = feld(lektion.as_deref(), "fach")?;
    }
    if id.is_none() {
        id = feld(feld(lektion.as_deref(), "thema")?.as_deref(), "fach")?;
    }
    let fach = match id.and_then(|i| i.parse::<Id>().ok()) {
        Some(i) => objekte::find(vault, i)?,
        None => None,
    };
    let fach = match (fach, cortex) {
        (None, Some(c)) => match super::protokoll::fach_des_cortex(vault, c)? {
            Some(i) => objekte::find(vault, i)?,
            None => None,
        },
        (f, _) => f,
    };
    Ok(fach
        .and_then(|f| crate::angaben::lies(&f.doc))
        .and_then(|a| a.hilfsmittel)
        .and_then(|h| h.modus))
}

/// Every formula the tutor lays or rewrites (`formel`, `zeilen`, `herkunft`) names its origin, in
/// a block and outside one (`brett_lege`); checked on `danach`, the state the call leaves.
pub fn pruefe_ereignisse(
    danach: &BrettStand,
    ereignisse: &[Event],
) -> std::result::Result<(), String> {
    for e in ereignisse {
        let geschrieben = |f: &Map<String, Value>| {
            ["formel", "zeilen", "herkunft"]
                .iter()
                .any(|k| f.contains_key(*k))
        };
        let id = match e.get("art").and_then(Value::as_str) {
            Some("brett_lege") => e.get("element").and_then(|el| el.get("id")),
            Some("brett_aendere")
                if e.get("felder")
                    .and_then(Value::as_object)
                    .is_some_and(geschrieben) =>
            {
                e.get("id")
            }
            _ => None,
        };
        let Some(id) = id.and_then(Value::as_str) else {
            continue;
        };
        if let Some(l) = danach
            .elemente
            .iter()
            .find(|l| l.element.get("id").and_then(Value::as_str) == Some(id))
        {
            pruefe(id, &l.element)?;
        }
    }
    Ok(())
}

/// Sets the mark on each formula of `brett_lege` and `brett_aendere` that names its origin but no
/// mark: the one lying there (`vorher`, his click stays when the tutor rewrites it), else the
/// suggestion. Refuses a `formelblatt` set anew in a subject without a formula sheet.
pub fn marken(
    formelsammlung: Option<&str>,
    vorher: Option<&BrettStand>,
    ereignisse: &mut [Event],
) -> std::result::Result<(), String> {
    for e in ereignisse.iter_mut() {
        let alt = vorher.and_then(|st| {
            let id = e.get("id")?.as_str()?;
            st.elemente
                .iter()
                .find(|l| l.element.get("id").and_then(Value::as_str) == Some(id))
        });
        let feld = if e.contains_key("element") {
            "element"
        } else {
            "felder"
        };
        let Some(Value::Object(m)) = e.get_mut(feld) else {
            continue;
        };
        let zeilen = m.get("zeilen").is_some_and(Value::is_array);
        let traeger: Vec<&mut Map<String, Value>> = if zeilen {
            m["zeilen"]
                .as_array_mut()
                .into_iter()
                .flatten()
                .filter_map(Value::as_object_mut)
                .collect()
        } else {
            vec![m]
        };
        for (i, f) in traeger.into_iter().enumerate() {
            let alte = alt.and_then(|a| match zeilen {
                true => a.element.get("zeilen")?.get(i)?.get("marke"),
                false => a.element.get("marke"),
            });
            if let (Some(h), None) = (f.get("herkunft").cloned(), f.get("marke")) {
                match alte {
                    Some(a) => {
                        f.insert("marke".into(), a.clone());
                    }
                    // A wrong origin is refused with its field by the element's rules, not here.
                    None => {
                        if let Ok(h) = serde_json::from_value(h) {
                            f.insert("marke".into(), json!(vorschlag(formelsammlung, &h)));
                        }
                    }
                }
            }
            let blatt = json!("formelblatt");
            if formelsammlung == Some("keine")
                && f.get("marke") == Some(&blatt)
                && alte != Some(&blatt)
            {
                return Err(
                    "`marke` „formelblatt“ geht hier nicht: In diesem Fach ist kein Formelblatt \
                     erlaubt. Nimm `auswendig` oder `hergeleitet`."
                        .into(),
                );
            }
        }
    }
    Ok(())
}

/// The learner changes the mark of a formula (test point 8): a `brett_aendere` by `ich` on the tile,
/// for a `rechnung` the whole list with the mark at line `zeile`, made under the board's lock.
pub fn marke_setzen(
    vault: &Vault,
    brett: &str,
    kachel: &str,
    zeile: Option<usize>,
    marke: FormelMarke,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    super::anhaengen_aus(
        vault,
        brett,
        |st| {
            let el = st.element(kachel).map(|l| &l.element).ok_or_else(|| {
                abgelehnt(format!(
                    "Die Kachel {kachel} liegt nicht auf dem Whiteboard."
                ))
            })?;
            let felder = match (el.get("art").and_then(Value::as_str), zeile) {
                (Some("formel" | "zeile"), None) if el.get("zeilen").is_none() => {
                    json!({ "marke": marke })
                }
                (Some("rechnung" | "formel"), Some(i)) => {
                    let mut zeilen = el.get("zeilen").cloned().unwrap_or_default();
                    let z = zeilen
                        .get_mut(i)
                        .and_then(Value::as_object_mut)
                        .ok_or_else(|| abgelehnt(format!("Die Kachel hat keine Zeile {i}.")))?;
                    z.insert("marke".into(), json!(marke));
                    json!({ "zeilen": zeilen })
                }
                _ => {
                    return Err(abgelehnt(
                        "Eine Marke hat nur eine Formel: `formel`, `zeile` oder eine Zeile (`zeile`) einer `rechnung`.",
                    ))
                }
            };
            let e = json!({"art": "brett_aendere", "id": kachel, "felder": felder, "wer": "ich"});
            Ok(vec![e.as_object().cloned().unwrap_or_default()])
        },
        jetzt,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::angaben::Hilfsmittel;
    use crate::bretter::{anhaengen, finde, lesen};

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-24T10:00:00+01:00").unwrap()
    }

    /// A board of a subject whose exam allows `modus`.
    fn brett(modus: &str) -> (tempfile::TempDir, Vault, String) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = crate::anlegen::fach_anlegen(&v, "Optik", true).unwrap();
        let h = Hilfsmittel {
            modus: Some(modus.into()),
            text: None,
        };
        crate::bearbeiten::setze_hilfsmittel(&v, &fach, &h).unwrap();
        let id = super::super::anlegen(&v, "Linsen", Some(&fach), None, None)
            .unwrap()
            .id;
        (dir, v, id)
    }

    fn quelle() -> Value {
        json!({"pdf": "Optik/Skript.pdf", "seite": 41, "abschnitt": "Formel 3.4"})
    }

    #[test]
    fn a_formula_without_origin_is_refused_with_its_field() {
        let formel = json!({"art": "formel", "formel": "$1/f = 1/g + 1/b$"});
        let f = pruefe("K", formel.as_object().unwrap()).unwrap_err();
        assert!(
            f.starts_with("`K`: Jede Formel") && f.contains("\"hergeleitet\""),
            "{f}"
        );
        let rechnung = json!({"art": "rechnung", "zeilen": [
            {"links": "$a$", "rechts": "$b$", "herkunft": quelle()},
            {"links": "$a$", "rechts": "$c$"},
        ]});
        let f = pruefe("R", rechnung.as_object().unwrap()).unwrap_err();
        assert!(f.starts_with("`R.zeilen[1]`"), "{f}");
        let mut ok = rechnung.clone();
        ok["zeilen"][1]["herkunft"] = json!("hergeleitet");
        assert_eq!(pruefe("R", ok.as_object().unwrap()), Ok(()));
        let text = json!({"art": "text", "text": "Merksatz"});
        assert_eq!(pruefe("T", text.as_object().unwrap()), Ok(()));
    }

    #[test]
    fn the_mark_follows_the_origin_and_never_suggests_a_sheet_the_exam_forbids() {
        let skript: FormelHerkunft = serde_json::from_value(quelle()).unwrap();
        let hier: FormelHerkunft = serde_json::from_value(json!("hergeleitet")).unwrap();
        for modus in [None, Some("keine"), Some("unklar")] {
            assert_eq!(vorschlag(modus, &skript), FormelMarke::Auswendig);
        }
        for modus in [Some("gestellt"), Some("eigene")] {
            assert_eq!(vorschlag(modus, &skript), FormelMarke::Formelblatt);
        }
        for modus in [None, Some("keine"), Some("gestellt")] {
            assert_eq!(vorschlag(modus, &hier), FormelMarke::Hergeleitet);
        }
    }

    #[test]
    fn the_suggestion_fills_only_missing_marks_and_keeps_the_sheet_out_where_there_is_none() {
        let lege = |el: Value| -> Event {
            json!({"art": "brett_lege", "element": el})
                .as_object()
                .unwrap()
                .clone()
        };
        let mut ev = vec![
            lege(json!({"art": "formel", "formel": "$x$", "herkunft": quelle()})),
            lege(
                json!({"art": "formel", "formel": "$y$", "herkunft": quelle(), "marke": "hergeleitet"}),
            ),
            lege(json!({"art": "formel", "formel": "$z$"})),
            json!({"art": "brett_aendere", "id": "R", "felder": {"zeilen": [
                {"links": "$a$", "rechts": "$b$", "herkunft": "hergeleitet"}]}})
            .as_object()
            .unwrap()
            .clone(),
        ];
        marken(Some("gestellt"), None, &mut ev).unwrap();
        assert_eq!(ev[0]["element"]["marke"], "formelblatt");
        assert_eq!(ev[1]["element"]["marke"], "hergeleitet", "his mark stays");
        assert!(
            ev[2]["element"].get("marke").is_none(),
            "no origin, no mark"
        );
        assert_eq!(ev[3]["felder"]["zeilen"][0]["marke"], "hergeleitet");

        let mut blatt = vec![lege(
            json!({"art": "formel", "formel": "$x$", "herkunft": quelle(), "marke": "formelblatt"}),
        )];
        let f = marken(Some("keine"), None, &mut blatt).unwrap_err();
        assert!(f.contains("kein Formelblatt"), "{f}");
        assert!(marken(Some("gestellt"), None, &mut blatt).is_ok());
    }

    #[test]
    fn his_click_stays_when_the_tutor_rewrites_the_formula() {
        let (_d, v, id) = brett("keine");
        let (f, r) = (Id::new().to_string(), Id::new().to_string());
        for el in [
            json!({"art": "formel", "id": f, "x": 0, "y": 0, "formel": "$x$",
                "herkunft": quelle(), "marke": "auswendig"}),
            json!({"art": "rechnung", "id": r, "x": 0, "y": 20, "zeilen": [
                {"links": "$a$", "rechts": "$b$", "herkunft": quelle(), "marke": "auswendig"}]}),
        ] {
            let e = json!({"art": "brett_lege", "element": el, "wer": "tutor"});
            anhaengen(&v, &id, e.as_object().unwrap().clone(), jetzt()).unwrap();
        }
        // He clicks: a sheet he is allowed after all, and a line he knows how to derive.
        marke_setzen(&v, &id, &r, Some(0), FormelMarke::Formelblatt, jetzt()).unwrap();
        marke_setzen(&v, &id, &f, None, FormelMarke::Hergeleitet, jetzt()).unwrap();
        let st = lesen(&v, &id).unwrap();
        let aendere = |id: &str, felder: Value| -> Event {
            json!({"art": "brett_aendere", "id": id, "felder": felder})
                .as_object()
                .unwrap()
                .clone()
        };
        let mut ev = vec![
            aendere(&f, json!({"formel": "$y$", "herkunft": quelle()})),
            aendere(
                &r,
                json!({"zeilen": [
                    {"links": "$a$", "rechts": "$b$", "herkunft": quelle()},
                    {"links": "$a$", "rechts": "$c$", "herkunft": quelle()}]}),
            ),
        ];
        marken(Some("keine"), Some(&st), &mut ev).unwrap();
        assert_eq!(
            ev[0]["felder"]["marke"], "hergeleitet",
            "no suggestion over his"
        );
        let z = &ev[1]["felder"]["zeilen"];
        assert_eq!(
            (&z[0]["marke"], &z[1]["marke"]),
            (&json!("formelblatt"), &json!("auswendig"))
        );

        // A sheet the tutor sets anew is still refused.
        let mut neu = vec![aendere(
            &r,
            json!({"zeilen": [
                {"links": "$a$", "rechts": "$b$", "herkunft": quelle(), "marke": "formelblatt"},
                {"links": "$a$", "rechts": "$c$", "herkunft": quelle(), "marke": "formelblatt"}]}),
        )];
        let f = marken(Some("keine"), Some(&st), &mut neu).unwrap_err();
        assert!(f.contains("kein Formelblatt"), "{f}");
    }

    #[test]
    fn every_formula_laid_or_rewritten_names_its_origin_also_without_a_block() {
        let (_d, v, id) = brett("gestellt");
        let alt = Id::new().to_string();
        let e = json!({"art": "brett_lege", "wer": "tutor",
            "element": {"art": "formel", "id": alt, "x": 0, "y": 0, "formel": "$x$"}});
        anhaengen(&v, &id, e.as_object().unwrap().clone(), jetzt()).unwrap();
        let st = lesen(&v, &id).unwrap();
        let ev = |e: Value| vec![e.as_object().unwrap().clone()];
        // Moving a tile written before K3 stays allowed; rewriting its formula does not.
        let schiebe = ev(json!({"art": "brett_aendere", "id": alt, "felder": {"x": 5}}));
        assert_eq!(pruefe_ereignisse(&st, &schiebe), Ok(()));
        let neu = ev(json!({"art": "brett_aendere", "id": alt, "felder": {"formel": "$y$"}}));
        let f = pruefe_ereignisse(&st, &neu).unwrap_err();
        assert!(f.starts_with(&format!("`{alt}`: Jede Formel")), "{f}");
        let lege = ev(json!({"art": "brett_lege", "element": {"id": alt}}));
        assert!(pruefe_ereignisse(&st, &lege).is_err());
    }

    #[test]
    fn the_subject_of_the_board_says_what_may_be_used() {
        let (_d, v, id) = brett("keine");
        let da = Wahl::Da(finde(&v, &id).unwrap().1);
        assert_eq!(formelsammlung(&v, &da).unwrap().as_deref(), Some("keine"));
        let frei = super::super::anlegen(&v, "Frei", None, None, None).unwrap();
        assert_eq!(formelsammlung(&v, &Wahl::Da(frei)).unwrap(), None);
    }

    #[test]
    fn lesson_and_topic_boards_and_one_still_to_be_made_ask_their_subject() {
        let (_d, v, id) = brett("keine");
        let fach = finde(&v, &id).unwrap().1.fach.unwrap();
        let objekt = |typ: &str, feld: &str, wert: &str| {
            let oid = Id::new();
            let mut doc = crate::frontmatter::Document::new(oid, typ, typ);
            doc.set(feld, wert);
            let datei = v.path("faecher").join(format!("{oid}-{typ}.md"));
            crate::frontmatter::write(&datei, &doc).unwrap();
            oid.to_string()
        };
        let thema = objekt("thema", "fach", &fach);
        // A lesson names its subject; one that does not still has it through its topic.
        let lektionen = [
            objekt("lektion", "fach", &fach),
            objekt("lektion", "thema", &thema),
        ];
        let mut wege = vec![(Some(thema.clone()), None)];
        wege.extend(lektionen.map(|l| (None, Some(l))));
        for (thema, lektion) in wege {
            let kopf =
                super::super::anlegen(&v, "B", None, thema.as_deref(), lektion.as_deref()).unwrap();
            let neu = Wahl::Neu {
                titel: "B".into(),
                thema,
                lektion,
            };
            for w in [Wahl::Da(kopf), neu] {
                assert_eq!(
                    formelsammlung(&v, &w).unwrap().as_deref(),
                    Some("keine"),
                    "{w:?}"
                );
            }
        }
    }

    #[test]
    fn a_click_changes_the_mark_of_a_formula_or_a_line_in_the_log() {
        let (_d, v, id) = brett("gestellt");
        let (f, r) = (Id::new().to_string(), Id::new().to_string());
        for el in [
            json!({"art": "formel", "id": f, "x": 0, "y": 0, "formel": "$1/f = 1/g + 1/b$",
                "herkunft": quelle(), "marke": "auswendig"}),
            json!({"art": "rechnung", "id": r, "x": 0, "y": 20, "zeilen": [
                {"links": "$a$", "rechts": "$b$", "herkunft": quelle(), "marke": "auswendig"},
                {"links": "$a$", "rechts": "$c$", "herkunft": "hergeleitet", "marke": "hergeleitet"}]}),
        ] {
            let e = json!({"art": "brett_lege", "element": el, "wer": "tutor"});
            anhaengen(&v, &id, e.as_object().unwrap().clone(), jetzt()).unwrap();
        }
        marke_setzen(&v, &id, &f, None, FormelMarke::Formelblatt, jetzt()).unwrap();
        marke_setzen(&v, &id, &r, Some(1), FormelMarke::Auswendig, jetzt()).unwrap();
        let st = lesen(&v, &id).unwrap();
        let el = |k: &str| {
            &st.elemente
                .iter()
                .find(|l| l.element["id"] == k)
                .unwrap()
                .element
        };
        assert_eq!(el(&f)["marke"], "formelblatt");
        assert_eq!(el(&f)["herkunft"], quelle(), "the origin stays");
        assert_eq!(el(&r)["zeilen"][0]["marke"], "auswendig");
        assert_eq!(el(&r)["zeilen"][1]["marke"], "auswendig");
        assert_eq!(el(&r)["zeilen"][1]["herkunft"], "hergeleitet");

        assert!(marke_setzen(&v, &id, &r, None, FormelMarke::Auswendig, jetzt()).is_err());
        assert!(marke_setzen(&v, &id, &r, Some(5), FormelMarke::Auswendig, jetzt()).is_err());
        assert!(marke_setzen(&v, &id, &f, Some(0), FormelMarke::Auswendig, jetzt()).is_err());
    }
}
