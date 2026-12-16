//! One piece of evidence from a tutor, written at once per question or solution step
//! (`docs/format/tutor.md`, „Belege des Tutors“): `tutor_beleg` in `sitzungen/`, appended only.
//! It is a log line, no content: which nodes, how it went, how much help. What it is worth is
//! decided by the reader in `gehirn::lernstand`, not here.

use serde_json::{json, Value};

use crate::gehirn::diagnostik::{FehlkonzeptTag, MAX_FEHLKONZEPT_ZEILE};
use crate::ki;
use crate::log;
use crate::{Id, Vault};

use super::eintrag::knoten_id;
use super::{gesperrt, Result, ORDNER};

/// More nodes and it is no longer clear which one it was about.
pub const MAX_BELEG_KNOTEN: usize = 3;
pub const FORMEN: &[&str] = &["frage", "schritt", "erklaeren"];
pub const ERGEBNISSE: &[&str] = &["richtig", "teilweise", "falsch"];
pub const FEHLER: &[&str] = &["verstaendnis", "fluechtig"];
/// The step was done for him; any number is a hint of that rung.
pub const VORGERECHNET: &str = "vorgerechnet";
pub const MAX_HINWEIS: u64 = 3;
pub const ART: &str = "tutor_beleg";
/// Has no `sitzung`, so time and the lists of sessions pass over it.
pub const ART_ZURUECK: &str = "tutor_beleg_zurueck";

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Beleg {
    /// The conversation it belongs to; `None` starts a new one.
    pub sitzung: Option<String>,
    pub knoten: Vec<String>,
    pub ergebnis: String,
    /// `0` to `3` (none, hint rung) or `"vorgerechnet"`; missing is `0`.
    pub hilfe: Option<Value>,
    pub form: Option<String>,
    pub fehler: Option<String>,
    /// Optional domain misconception tag (`FehlkonzeptTag`), only on `teilweise` or `falsch`.
    pub fehlkonzept: Option<String>,
    /// Optional short single-line note for the wrong step, only on `teilweise` or `falsch`.
    pub fehlkonzept_zeile: Option<String>,
    /// A task from `aufgabe_stellen`: its session, and `hilfe` at least what the task got.
    pub aufgabe: Option<String>,
}

/// Order of help, so a lower `hilfe` of the model can be raised to what the task got.
fn rang(hilfe: &Value) -> u64 {
    hilfe.as_u64().unwrap_or(MAX_HINWEIS + 1)
}

fn eins_von(wert: &str, erlaubt: &[&str], name: &str) -> Result<String> {
    let w = wert.trim();
    if erlaubt.contains(&w) {
        Ok(w.to_string())
    } else {
        gesperrt(&format!("`{name}` ist {}.", erlaubt.join(", ")))
    }
}

/// The checked event without `t`, and its session. Writes nothing (dry run).
pub fn pruefe(vault: &Vault, b: &Beleg) -> Result<(Id, Value)> {
    ki::geraet(vault)?;
    let gegeben = match b.sitzung.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => Some(s
            .parse::<Id>()
            .or_else(|_| gesperrt("`sitzung` ist keine gültige ID; nimm die aus der letzten Antwort von `beleg_melden` oder lass sie weg."))?),
        None => None,
    };
    let aufgabe = b
        .aufgabe
        .as_deref()
        .map(str::trim)
        .filter(|a| !a.is_empty());
    let von_aufgabe = aufgabe
        .map(|a| super::uebung::hilfe_bisher(vault, a))
        .transpose()?;
    let sitzung =
        match (gegeben, &von_aufgabe) {
            (Some(g), Some((s, _))) if g != *s => return gesperrt(
                "`sitzung` passt nicht zu `aufgabe`; lass `sitzung` weg, die Aufgabe kennt ihre.",
            ),
            (_, Some((s, _))) => *s,
            (Some(g), None) => g,
            (None, None) => Id::new(),
        };
    if b.knoten.is_empty() || b.knoten.len() > MAX_BELEG_KNOTEN {
        return gesperrt(&format!(
            "`knoten` hat 1 bis {MAX_BELEG_KNOTEN} IDs aus `lernstand`."
        ));
    }
    let mut knoten = Vec::new();
    for k in &b.knoten {
        let k = knoten_id(vault, k).or_else(|_| {
            gesperrt(&format!(
                "Einen Knoten `{}` gibt es nicht, es wurde nichts geschrieben. Nimm IDs aus `lernstand`; fehlt das Konzept, schlag es mit `knoten_vorschlagen` vor und melde den Beleg nach der Bestätigung oder ohne diesen Knoten.",
                k.trim()
            ))
        })?;
        if !knoten.contains(&k) {
            knoten.push(k);
        }
    }
    let ergebnis = eins_von(&b.ergebnis, ERGEBNISSE, "ergebnis")?;
    let hilfe = match &b.hilfe {
        None | Some(Value::Null) => json!(0),
        Some(Value::Number(n)) if n.as_u64().is_some_and(|n| n <= MAX_HINWEIS) => json!(n),
        Some(Value::String(s)) if s.trim() == VORGERECHNET => json!(VORGERECHNET),
        Some(_) => {
            return gesperrt(&format!(
                "`hilfe` ist 0 (ohne), 1 bis {MAX_HINWEIS} (Stufe des Hinweises) oder `{VORGERECHNET}`."
            ))
        }
    };
    let hilfe = match von_aufgabe {
        Some((_, mindestens)) if rang(&mindestens) > rang(&hilfe) => mindestens,
        _ => hilfe,
    };
    let mut ev = json!({
        "sitzung": sitzung.to_string(),
        "knoten": knoten,
        "ergebnis": ergebnis,
        "hilfe": hilfe,
    });
    if let Some(a) = aufgabe {
        ev["aufgabe"] = a.into();
    }
    if let Some(f) = &b.form {
        ev["form"] = eins_von(f, FORMEN, "form")?.into();
    }
    if let Some(f) = &b.fehler {
        if ergebnis == "richtig" {
            return gesperrt("`fehler` nur bei `teilweise` oder `falsch`.");
        }
        ev["fehler"] = eins_von(f, FEHLER, "fehler")?.into();
    }
    if let Some(raw) = b
        .fehlkonzept
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if ergebnis == "richtig" {
            return gesperrt("`fehlkonzept` nur bei `teilweise` oder `falsch`.");
        }
        let tag: FehlkonzeptTag = raw.parse().or_else(|_| {
            gesperrt(&format!(
                "`fehlkonzept` ist {}.",
                FehlkonzeptTag::NAMEN.join(", ")
            ))
        })?;
        ev["fehlkonzept"] = tag.as_str().into();
    }
    if let Some(raw) = b.fehlkonzept_zeile.as_deref() {
        let zeile: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
        if !zeile.is_empty() {
            if ergebnis == "richtig" {
                return gesperrt("`fehlkonzept_zeile` nur bei `teilweise` oder `falsch`.");
            }
            if zeile.chars().count() > MAX_FEHLKONZEPT_ZEILE {
                return gesperrt(&format!(
                    "`fehlkonzept_zeile` hat höchstens {MAX_FEHLKONZEPT_ZEILE} Zeichen."
                ));
            }
            ev["fehlkonzept_zeile"] = zeile.into();
        }
    }
    Ok((sitzung, ev))
}

/// Checks `b` and appends it; returns the session for the next piece of evidence and the `id` a
/// withdrawal ([`zurueck`]) points at.
pub fn melden(vault: &Vault, b: &Beleg) -> Result<(Id, Id)> {
    let (sitzung, felder) = pruefe(vault, b)?;
    let Value::Object(mut ev) = felder else {
        unreachable!("built as an object");
    };
    let id = Id::new();
    ev.insert("art".into(), ART.into());
    ev.insert("id".into(), id.to_string().into());
    ev.insert(
        "t".into(),
        chrono::Local::now()
            .fixed_offset()
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
            .into(),
    );
    log::append(&vault.path(ORDNER), &ki::geraet(vault)?, ev)?;
    Ok((sitzung, id))
}

/// The piece of evidence `beleg` names, if it exists and is not yet taken back. Writes nothing.
/// Only lines of `art: tutor_beleg` are looked at, so nothing of the learner can be reached.
pub fn zurueck_pruefe(vault: &Vault, beleg: &str) -> Result<Id> {
    ki::geraet(vault)?;
    let id = beleg.trim().parse::<Id>().or_else(|_| {
        gesperrt("`beleg` ist keine gültige ID; nimm die aus der Antwort von `beleg_melden`.")
    })?;
    let id_text = id.to_string();
    let events_log = log::read_shared(&vault.path(ORDNER))?;
    let events = &events_log.events;
    let von = |art: &str, feld: &str| {
        events.iter().any(|e| {
            e.get("art").and_then(Value::as_str) == Some(art)
                && e.get(feld).and_then(Value::as_str) == Some(id_text.as_str())
        })
    };
    if !von(ART, "id") {
        return gesperrt(&format!(
            "Einen Beleg `{id}` gibt es nicht, es wurde nichts geschrieben. Zurücknehmen lassen sich nur Belege aus `beleg_melden`, mit der `beleg`-ID aus dessen Antwort."
        ));
    }
    if von(ART_ZURUECK, "beleg") {
        return gesperrt(&format!(
            "Der Beleg `{id}` ist schon zurückgenommen, es wurde nichts geschrieben."
        ));
    }
    Ok(id)
}

/// Takes the piece of evidence back with a new line; the old one stays (append only) and the
/// learning state passes over both.
pub fn zurueck(vault: &Vault, beleg: &str) -> Result<Id> {
    let id = zurueck_pruefe(vault, beleg)?;
    let ev = json!({"art": ART_ZURUECK, "beleg": id.to_string()});
    let Value::Object(ev) = ev else {
        unreachable!("built as an object");
    };
    log::append(&vault.path(ORDNER), &ki::geraet(vault)?, ev)?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gefuehrt::GefuehrtFehler;

    const KNOTEN: &str = "01JC8Z5Q6V3T9X0M2K4N7R8S1A";
    const FREMD: &str = "01JC8Z5Q6V3T9X0M2K4N7R8S1B";

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let k = v.path("knoten");
        std::fs::create_dir_all(&k).unwrap();
        std::fs::write(
            k.join(format!("{KNOTEN}-energie.md")),
            format!("---\nid: {KNOTEN}\ntyp: knoten\nschema: 1\ntitel: Energieerhaltung\naussage: x\n---\n"),
        )
        .unwrap();
        (d, v)
    }

    fn beleg() -> Beleg {
        Beleg {
            knoten: vec![KNOTEN.into()],
            ergebnis: "richtig".into(),
            hilfe: Some(json!(2)),
            form: Some("schritt".into()),
            ..Beleg::default()
        }
    }

    fn zeilen(v: &Vault) -> Vec<log::Event> {
        log::read_all(&v.path(ORDNER)).unwrap().events
    }

    fn fehler(v: &Vault, b: &Beleg) -> String {
        match melden(v, b) {
            Err(GefuehrtFehler::Gesperrt(m)) => m,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_piece_of_evidence_is_one_line_and_names_its_session() {
        let (_d, v) = vault();
        let (s, _) = melden(&v, &beleg()).unwrap();
        let mut zweiter = beleg();
        zweiter.sitzung = Some(s.to_string());
        zweiter.ergebnis = "falsch".into();
        zweiter.fehler = Some("fluechtig".into());
        zweiter.hilfe = Some(json!(VORGERECHNET));
        assert_eq!(melden(&v, &zweiter).unwrap().0, s);
        let z = zeilen(&v);
        assert_eq!(z.len(), 2);
        assert_eq!(z[0]["art"], "tutor_beleg");
        assert_eq!(z[0]["sitzung"], s.to_string());
        assert_eq!(z[0]["knoten"], json!([KNOTEN]));
        assert_eq!(
            (&z[0]["hilfe"], &z[0]["form"]),
            (&json!(2), &json!("schritt"))
        );
        assert!(z[0].get("fehler").is_none() && z[0].get("text").is_none());
        assert_eq!(
            (&z[1]["hilfe"], &z[1]["fehler"]),
            (&json!("vorgerechnet"), &json!("fluechtig"))
        );
    }

    fn zurueck_fehler(v: &Vault, beleg: &str) -> String {
        match zurueck(v, beleg) {
            Err(GefuehrtFehler::Gesperrt(m)) => m,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn evidence_is_taken_back_once_by_a_new_line_pointing_at_it() {
        let (_d, v) = vault();
        let (_, id) = melden(&v, &beleg()).unwrap();
        zurueck_pruefe(&v, &id.to_string()).unwrap();
        assert_eq!(zeilen(&v).len(), 1, "a dry run writes nothing");
        zurueck(&v, &format!(" {id} ")).unwrap();
        let z = zeilen(&v);
        assert_eq!(z.len(), 2);
        assert_eq!(z[0]["id"], id.to_string());
        assert_eq!(z[1]["art"], "tutor_beleg_zurueck");
        assert_eq!(z[1]["beleg"], id.to_string());
        // No session: time and the lists of sessions pass over it.
        assert!(z[1].get("sitzung").is_none());
        assert!(zurueck_fehler(&v, &id.to_string()).contains("schon zurückgenommen"));
        assert_eq!(zeilen(&v).len(), 2);
    }

    #[test]
    fn only_evidence_of_the_tutor_can_be_taken_back() {
        let (_d, v) = vault();
        assert!(zurueck_fehler(&v, "x").contains("keine gültige ID"));
        assert!(zurueck_fehler(&v, FREMD).contains("gibt es nicht"));
        // Any other line with an `id`, here one of the learner, is out of reach.
        log::append(
            &v.path(ORDNER),
            "pc",
            json!({"art": "versuch", "id": FREMD, "sitzung": KNOTEN})
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        assert!(zurueck_fehler(&v, FREMD).contains("gibt es nicht"));
        assert_eq!(zeilen(&v).len(), 1);
    }

    #[test]
    fn an_unknown_node_writes_nothing_and_points_to_the_proposal() {
        let (_d, v) = vault();
        let mut b = beleg();
        b.knoten = vec![KNOTEN.into(), FREMD.into()];
        let m = fehler(&v, &b);
        assert!(m.contains(FREMD) && m.contains("knoten_vorschlagen"), "{m}");
        assert!(zeilen(&v).is_empty());
    }

    #[test]
    fn inputs_are_checked_before_anything_is_written() {
        let (_d, v) = vault();
        let mit = |f: &dyn Fn(&mut Beleg)| {
            let mut b = beleg();
            f(&mut b);
            fehler(&v, &b)
        };
        assert!(mit(&|b| b.knoten.clear()).contains("knoten"));
        assert!(mit(&|b| b.knoten = vec![KNOTEN.into(); 4]).contains("knoten"));
        assert!(mit(&|b| b.ergebnis = "gut".into()).contains("ergebnis"));
        assert!(mit(&|b| b.hilfe = Some(json!(4))).contains("hilfe"));
        assert!(mit(&|b| b.hilfe = Some(json!("loesung"))).contains("hilfe"));
        assert!(mit(&|b| b.form = Some("dialog".into())).contains("form"));
        assert!(mit(&|b| b.fehler = Some("fluechtig".into())).contains("fehler"));
        assert!(mit(&|b| b.fehlkonzept = Some("vorzeichen".into())).contains("fehlkonzept"));
        assert!(mit(&|b| b.fehlkonzept_zeile = Some("a = -b".into())).contains("fehlkonzept_zeile"));
        assert!(mit(&|b| {
            b.ergebnis = "falsch".into();
            b.fehlkonzept = Some("irgendwas".into());
        })
        .contains("fehlkonzept"));
        assert!(mit(&|b| {
            b.ergebnis = "falsch".into();
            b.fehlkonzept_zeile = Some("x".repeat(MAX_FEHLKONZEPT_ZEILE + 1));
        })
        .contains("fehlkonzept_zeile"));
        assert!(mit(&|b| b.sitzung = Some("x".into())).contains("sitzung"));
        assert!(zeilen(&v).is_empty());
    }

    #[test]
    fn fehlkonzept_tag_and_line_are_logged_on_wrong_step() {
        let (_d, v) = vault();
        let mut b = beleg();
        b.ergebnis = "falsch".into();
        b.fehlkonzept = Some("unzulaessige_naeherung".into());
        b.fehlkonzept_zeile = Some("  sin(x) ≈ x\n  bei x = 1.5  ".into());
        melden(&v, &b).unwrap();
        let z = zeilen(&v);
        assert_eq!(z.len(), 1);
        assert_eq!(z[0]["fehlkonzept"], "unzulaessige_naeherung");
        assert_eq!(z[0]["fehlkonzept_zeile"], "sin(x) ≈ x bei x = 1.5");
    }
}
