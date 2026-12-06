//! „Heute in der Vorlesung“ (KW12): what was new on a university day, ordered by the core. The first
//! source is today's recording (VL12: sections with topics from VL9, open markers). Without one the
//! app asks him once, in a short question, which topics the lecture had; his answer is one line in the log (`wb_vorlesung`). The core then gives each topic one
//! line: new, tied to something that caught (KW8), relevant for the exam (KW10), at most three
//! points. Without his answer the core says so and the model guesses nothing. Nothing is stored
//! but his answer.

use std::collections::{BTreeSet, HashMap};

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;
use serde_json::{json, Value};

use super::{protokoll, vergessen};
use crate::error::Result;
use crate::{lehrhinweise, Id, Vault};

/// At most this many points: a look of one minute in the evening.
pub const MAX_PUNKTE: usize = 3;

/// One topic of today's lecture with the one line about it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungPunkt.ts"))]
pub struct VorlesungPunkt {
    pub thema: String,
    pub titel: String,
    /// The subject of the topic, to start its lesson.
    pub fach: Option<String>,
    /// The Cortex folder of that subject on this device, which the lesson window wants: its
    /// offer matches files by this folder, not by the subject ID. `None` when none or two fit.
    pub cortex: Option<String>,
    /// „neu“, „hängt an X, das hakte“, „prüfungsrelevant“, joined by „, “.
    pub zeile: String,
}

/// Where the topics of today come from; the answer of the tutor says it, never hides it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungQuelle.ts"))]
pub enum VorlesungQuelle {
    /// A recording of today, cut into sections with topics (VL9).
    Aufnahme,
    /// Only his own answer to the question.
    Antwort,
    /// Neither: the tutor asks.
    Keine,
}

/// What the core knows of today's lecture.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungHeute.ts"))]
pub struct VorlesungHeute {
    /// `false`: he has not said yet what was on today; the app or the tutor asks him.
    pub gesagt: bool,
    /// Where the topics come from; with a recording and his answer: the recording.
    pub quelle: VorlesungQuelle,
    /// Markers of today's recordings not ticked off yet (not understood, to think over, …).
    pub offene_marker: u32,
    /// At most [`MAX_PUNKTE`], the ones with most to say first.
    pub punkte: Vec<VorlesungPunkt>,
}

/// His answer: the topics (IDs) the lecture had on the day of `jetzt`, optionally in his words.
pub fn gehoert(
    vault: &Vault,
    themen: &[String],
    text: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let mut e = crate::log::Event::new();
    e.insert("art".into(), protokoll::ART_VORLESUNG.into());
    e.insert("themen".into(), json!(themen));
    if let Some(t) = text.map(str::trim).filter(|t| !t.is_empty()) {
        e.insert("text".into(), t.into());
    }
    protokoll::schreibe(vault, e, jetzt)?;
    Ok(())
}

/// The topics he named for the day `heute`, in the order he named them, each once.
fn genannt(vault: &Vault, heute: NaiveDate) -> Result<Vec<String>> {
    let mut aus: Vec<String> = Vec::new();
    for e in protokoll::lesen(vault, None)? {
        let von_heute = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .is_some_and(|t| t.date_naive() == heute);
        if von_heute && e.get("art").and_then(Value::as_str) == Some(protokoll::ART_VORLESUNG) {
            for t in e
                .get("themen")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                if let Some(t) = t.as_str().filter(|t| !aus.iter().any(|a| a == t)) {
                    aus.push(t.to_string());
                }
            }
        }
    }
    Ok(aus)
}

/// The topics of today's recordings (sections of VL9, in lecture order, each once) and how many
/// of their markers are still open. No Leseplan: without a recording or his answer nothing is
/// guessed.
fn aufnahmen(vault: &Vault, heute: NaiveDate) -> Result<(Vec<String>, u32)> {
    let mut themen: Vec<String> = Vec::new();
    let mut offen = 0;
    for v in crate::vorlesung::vom_tag(vault, heute)? {
        for t in v.abschnitte.iter().flat_map(|a| a.themen.iter()) {
            if !themen.contains(t) {
                themen.push(t.clone());
            }
        }
        offen += crate::vorlesung::marker(vault, v.id)?
            .iter()
            .filter(|m| !m.erledigt)
            .count() as u32;
    }
    Ok((themen, offen))
}

/// The topics a topic stands on: the topics of the premises (`folgt_aus`) of its statements,
/// other than itself.
fn grundlagen(g: &crate::gehirn::Gehirn, thema: Id) -> BTreeSet<Id> {
    g.knoten
        .values()
        .filter(|k| k.themen.contains(&thema))
        .flat_map(|k| k.folgt_aus.iter().flatten())
        .filter_map(|p| g.knoten.get(p))
        .flat_map(|p| p.themen.iter().copied())
        .filter(|t| *t != thema)
        .collect()
}

/// Today's lecture, ordered (see the module).
pub fn heute(vault: &Vault, heute: NaiveDate) -> Result<VorlesungHeute> {
    let (mut genannt, offene_marker) = aufnahmen(vault, heute)?;
    let quelle = if genannt.is_empty() {
        VorlesungQuelle::Antwort
    } else {
        VorlesungQuelle::Aufnahme
    };
    for t in self::genannt(vault, heute)? {
        if !genannt.contains(&t) {
            genannt.push(t);
        }
    }
    if genannt.is_empty() {
        return Ok(VorlesungHeute {
            gesagt: false,
            quelle: VorlesungQuelle::Keine,
            offene_marker,
            punkte: Vec::new(),
        });
    }
    let gehirn = crate::gehirn::Gehirn::laden(vault)?;
    let zuletzt = vergessen::zuletzt(vault)?;
    let hakte: HashMap<String, String> = lehrhinweise::hakte_alle(vault);
    let mut punkte: Vec<(usize, VorlesungPunkt)> = Vec::new();
    for id in genannt {
        let Ok((id, titel, fach)) = lehrhinweise::thema_finden(vault, &id, None) else {
            continue;
        };
        let mut zeilen: Vec<String> = Vec::new();
        // New: no whiteboard of it before today (the answer itself is no whiteboard).
        if zuletzt.get(&id).is_none_or(|d| *d >= heute) {
            zeilen.push("neu".into());
        }
        // Tied to something that caught: it caught itself, or a topic it stands on did.
        if hakte.contains_key(&id) {
            zeilen.push("hakte schon einmal".into());
        } else if let Some(grund) = id.parse::<Id>().ok().and_then(|t| {
            grundlagen(&gehirn, t)
                .into_iter()
                .filter(|g| hakte.contains_key(&g.to_string()))
                .find_map(|g| {
                    lehrhinweise::thema_finden(vault, &g.to_string(), None)
                        .ok()
                        .map(|(_, titel, _)| titel)
                })
        }) {
            zeilen.push(format!("hängt an „{grund}“, das hakte"));
        }
        let relevant = fach
            .and_then(|f| lehrhinweise::relevanz(vault, f, &id, &titel))
            .is_some_and(|r| r.pruefungsrelevant());
        if relevant {
            zeilen.push("prüfungsrelevant".into());
        }
        // Without any of the three there is nothing to say about it.
        if zeilen.is_empty() {
            continue;
        }
        let cortex = super::whiteboards::cortex_des_themas(vault, &id)?;
        punkte.push((
            zeilen.len(),
            VorlesungPunkt {
                thema: id,
                titel,
                fach: fach.map(|f| f.to_string()),
                cortex,
                zeile: zeilen.join(", "),
            },
        ));
    }
    // Stable: among equal weight the order he named them stays.
    punkte.sort_by_key(|p| std::cmp::Reverse(p.0));
    Ok(VorlesungHeute {
        gesagt: true,
        quelle,
        offene_marker,
        punkte: punkte
            .into_iter()
            .take(MAX_PUNKTE)
            .map(|(_, p)| p)
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const T0: &str = "2026-12-05T10:00:00+01:00";

    fn jetzt(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    /// A subject with the topics `titel`; their IDs in the same order.
    fn vault(titel: &[&str]) -> (tempfile::TempDir, Vault, Vec<String>) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = Id::new();
        // Named as the vault names them (`{id}-slug`): `objekte::find` looks there first.
        let ordner = v.root().join(format!("faecher/{fach}-optik"));
        fs::create_dir_all(ordner.join("themen")).unwrap();
        fs::write(
            ordner.join("fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\ncortex: 19-Optik\n---\n"),
        )
        .unwrap();
        let ids: Vec<String> = titel
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let id = Id::new();
                fs::write(
                    ordner.join(format!("themen/{id}-t{i}.md")),
                    format!(
                        "---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {t}\nfach: {fach}\n---\n"
                    ),
                )
                .unwrap();
                id.to_string()
            })
            .collect();
        (dir, v, ids)
    }

    fn knoten(v: &Vault, titel: &str, thema: &str, folgt: Option<&str>) -> String {
        let id = Id::new();
        let folgt = folgt.map_or(String::new(), |f| format!("folgt_aus: [[{f}]]\n"));
        fs::create_dir_all(v.root().join("knoten")).unwrap();
        fs::write(
            v.root().join(format!("knoten/{id}.md")),
            format!("---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: begriff\nthemen: [{thema}]\n{folgt}---\n"),
        )
        .unwrap();
        id.to_string()
    }

    fn log(v: &Vault, e: Value) {
        let Value::Object(m) = e else { panic!() };
        crate::log::append(&v.path(protokoll::ORDNER), "test", m).unwrap();
    }

    #[test]
    fn without_his_answer_the_core_says_so_and_with_it_orders_at_most_three_points() {
        let (_d, v, t) = vault(&["Linsen", "Strahlen", "Wellen", "Beugung"]);
        let heute = jetzt("2026-12-06T18:00:00+01:00").date_naive();
        let h = super::heute(&v, heute).unwrap();
        assert!(!h.gesagt && h.punkte.is_empty());

        // Linsen stand on Strahlen, and Strahlen caught on a board before.
        let basis = knoten(&v, "Brechung", &t[1], None);
        knoten(&v, "Linsengleichung", &t[0], Some(&basis));
        log(
            &v,
            json!({"art": "wb_plan", "brett": "b1", "thema": t[1], "t": T0}),
        );
        log(
            &v,
            json!({"art": "wb_nebenkachel", "brett": "b1", "sorte": "frage", "nummer": "1a",
            "text": "Warum bricht es?", "t": "2026-12-05T10:05:00+01:00"}),
        );
        // Wellen was on a board long ago and never caught; Beugung is new.
        log(
            &v,
            json!({"art": "wb_plan", "brett": "b2", "thema": t[2], "t": "2026-10-01T10:00:00+02:00"}),
        );
        // His answer of yesterday does not count today; today's does, a topic named twice once.
        gehoert(
            &v,
            &[t[3].clone()],
            None,
            jetzt("2026-12-05T20:00:00+01:00"),
        )
        .unwrap();
        assert!(!super::heute(&v, heute).unwrap().gesagt);
        gehoert(
            &v,
            &[t[0].clone(), t[2].clone(), t[3].clone()],
            Some("Linsen und Beugung"),
            jetzt("2026-12-06T17:00:00+01:00"),
        )
        .unwrap();
        gehoert(
            &v,
            &[t[0].clone()],
            None,
            jetzt("2026-12-06T17:30:00+01:00"),
        )
        .unwrap();
        let h = super::heute(&v, heute).unwrap();
        assert!(h.gesagt);
        let zeilen: Vec<(&str, &str)> = h
            .punkte
            .iter()
            .map(|p| (p.titel.as_str(), p.zeile.as_str()))
            .collect();
        // Linsen: new and tied to Strahlen (most to say); Beugung: new; Wellen: seen, nothing.
        assert_eq!(
            zeilen,
            [
                ("Linsen", "neu, hängt an „Strahlen“, das hakte"),
                ("Beugung", "neu"),
            ]
        );
        assert!(h.punkte[0].fach.is_some());
        // The lesson window needs the Cortex folder of the subject, not its ID (KB8).
        assert_eq!(h.punkte[0].cortex, None);
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir(drive.path().join("19-Optik")).unwrap();
        let vid = crate::dateien::einrichten(&v, drive.path()).unwrap().id;
        crate::dateien::schalter_setzen(
            &v,
            vid,
            "19-Optik",
            crate::dateien::Schalter::Cortex,
            true,
        )
        .unwrap();
        let h = super::heute(&v, heute).unwrap();
        assert_eq!(h.punkte[0].cortex.as_deref(), Some("19-Optik"));
        // More than three: only three.
        let (_d2, v2, t2) = vault(&["A", "B", "C", "D", "E"]);
        gehoert(&v2, &t2, None, jetzt("2026-12-06T17:00:00+01:00")).unwrap();
        assert_eq!(super::heute(&v2, heute).unwrap().punkte.len(), MAX_PUNKTE);
    }

    /// VL12: a recording of today with topics is the first source and says so; his answer only
    /// adds; yesterday's recording and a recording without topics tell nothing.
    #[test]
    fn a_recording_of_today_is_the_first_source_and_the_answer_only_adds() {
        use crate::objekte::{self, Typ};
        use crate::vorlesung::{self, abschnitte::Abschnitt, Quelle, Vorlesung};
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let fid = fach.id().unwrap();
        let linsen = objekte::create(&v, Typ::Thema, "Linsen", Some(fid)).unwrap();
        let beugung = objekte::create(&v, Typ::Thema, "Beugung", Some(fid)).unwrap();
        let (linsen, beugung) = (
            linsen.id().unwrap().to_string(),
            beugung.id().unwrap().to_string(),
        );
        let heute: NaiveDate = "2026-12-06".parse().unwrap();
        let aufnahme = |nummer: u32, datum: &str, themen: Vec<String>| {
            let id = Id::new();
            vorlesung::schreiben(
                &v,
                &Vorlesung {
                    id,
                    fach: fid.to_string(),
                    titel: format!("VO {nummer:02}"),
                    nummer,
                    datum: datum.parse().unwrap(),
                    dauer: 600,
                    quelle: Quelle::Datei,
                    modell: Some("test".into()),
                    text_bis: None,
                    stuecke: Vec::new(),
                    abschnitte: vec![Abschnitt {
                        sekunde: 0,
                        titel: None,
                        themen,
                    }],
                    kandidaten: Vec::new(),
                },
            )
            .unwrap();
            id
        };
        // Yesterday's recording and one of today without topics: nothing to go by, the tutor asks.
        aufnahme(1, "2026-12-05", vec![linsen.clone()]);
        let leer = aufnahme(2, "2026-12-06", Vec::new());
        let h = super::heute(&v, heute).unwrap();
        assert!(!h.gesagt && h.quelle == VorlesungQuelle::Keine && h.punkte.is_empty());
        // Today's recording with a topic: the topic comes without any answer of his.
        let id = aufnahme(3, "2026-12-06", vec![linsen.clone()]);
        vorlesung::marker_setzen(&v, id, vorlesung::Was::NichtVerstanden, 5, "Brennweite").unwrap();
        let m = vorlesung::marker_setzen(&v, leer, vorlesung::Was::Merken, 1, "x").unwrap();
        vorlesung::marker_erledigen(&v, leer, m.id, true).unwrap();
        let h = super::heute(&v, heute).unwrap();
        assert!(h.gesagt);
        assert_eq!(h.quelle, VorlesungQuelle::Aufnahme);
        assert_eq!(h.offene_marker, 1);
        assert_eq!(h.punkte.len(), 1);
        assert_eq!(h.punkte[0].thema, linsen);
        // His answer adds a topic the recording lacks; the source stays the recording.
        gehoert(
            &v,
            std::slice::from_ref(&beugung),
            None,
            jetzt("2026-12-06T17:00:00+01:00"),
        )
        .unwrap();
        let h = super::heute(&v, heute).unwrap();
        assert_eq!(h.quelle, VorlesungQuelle::Aufnahme);
        assert_eq!(
            h.punkte
                .iter()
                .map(|p| p.thema.as_str())
                .collect::<Vec<_>>(),
            [linsen.as_str(), beugung.as_str()]
        );
    }
}
