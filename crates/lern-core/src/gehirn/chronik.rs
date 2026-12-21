//! "Was ist passiert": what was done, renewed or added lately, as a calm list in the brain.
//!
//! The brain is where everything meets, so this list reads what is there anyway and writes
//! nothing: sessions, cards and mock exams from the logs, new notes from their IDs, writes of
//! the bridge from its trail, confirmed proposals from their originals. No model is called and
//! no file is added (`docs/format/verlauf.md`).

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset, NaiveDate, SecondsFormat};
use serde::Serialize;
use serde_json::Value;

use super::Gehirn;
use crate::altpruefung::Pruefung;
use crate::bruecke::{self, SpurEintrag};
use crate::eingang;
use crate::error::Result;
use crate::log::Event;
use crate::notizen;
use crate::objekte::{self, Typ};
use crate::probepruefung;
use crate::zuruecksetzen::Sicht;
use crate::{Id, Vault};

use super::lernstand::Gelesen;
use super::verlauf::zeit_der_id;

/// Writes of one client within this many minutes are one line: a KI that writes 40 nodes in one
/// go is one thing that happened.
const BRUECKE_FENSTER_MIN: i64 = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ChronikArt.ts"))]
pub enum ChronikArt {
    Lektion,
    Aufgabe,
    Tutor,
    Karten,
    Probe,
    Notiz,
    Bruecke,
    Bestaetigt,
}

/// Where a click on an entry leads. `keins`: what happened has no place to go to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ChronikZiel.ts"))]
pub enum ChronikZiel {
    Keins,
    Knoten {
        id: Id,
    },
    Lektion {
        lektion: Id,
        thema: Option<Id>,
        titel: String,
    },
    Notiz {
        id: Id,
    },
    /// A subject, a topic in it, or its mock exams (`probe`).
    Fach {
        fach: String,
        thema: Option<String>,
        probe: bool,
    },
    Karten,
    Tutor,
    Eingang,
}

/// One thing that happened. The sentence around it is the app's business.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ChronikEintrag.ts"))]
pub struct ChronikEintrag {
    /// ISO with offset. Sessions and groups: their end.
    pub t: String,
    pub art: ChronikArt,
    pub titel: String,
    /// How many things this line stands for: cards of a day, writes of one go.
    pub anzahl: u32,
    /// Of a write of the bridge: `neu`, `geaendert` or `geantwortet`. Of a mock exam:
    /// `abgegeben` or `begonnen`.
    pub aktion: Option<String>,
    /// The client that wrote, by its own account.
    pub wer: Option<String>,
    pub ziel: ChronikZiel,
}

fn text<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

fn zeit(e: &Event) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(text(e, "t")?).ok()
}

/// The events of a lesson. Tutor, mock exams and questions share the folder and the field `sitzung`.
const SITZUNG_ARTEN: [&str; 11] = [
    "start",
    "schritt",
    "versuch",
    "selbstvergleich",
    "wette",
    "hinweis",
    "loesung",
    "verlassen",
    "fehlertyp",
    "sprung",
    "ende",
];

struct Roh {
    t: DateTime<FixedOffset>,
    art: ChronikArt,
    titel: String,
    anzahl: u32,
    aktion: Option<String>,
    wer: Option<String>,
    ziel: ChronikZiel,
}

impl Roh {
    fn neu(t: DateTime<FixedOffset>, art: ChronikArt, titel: String, ziel: ChronikZiel) -> Roh {
        Roh {
            t,
            art,
            titel,
            anzahl: 1,
            aktion: None,
            wer: None,
            ziel,
        }
    }
}

fn lektions_ziel(g: &Gehirn, id: Id) -> Option<(String, bool, ChronikZiel)> {
    let l = g.lektionen.get(&id)?;
    let ziel = ChronikZiel::Lektion {
        lektion: id,
        thema: l.thema,
        titel: l.titel.clone(),
    };
    Some((l.titel.clone(), l.rolle.is_some(), ziel))
}

/// A lesson once per session, at its last event. Build sessions are the author's, not learning.
fn lektionen(events: &[Event], g: &Gehirn, verborgen: &BTreeSet<Id>, out: &mut Vec<Roh>) {
    let mut sitzungen: BTreeMap<&str, Vec<&Event>> = BTreeMap::new();
    for e in events {
        if let (Some(s), Some(a)) = (text(e, "sitzung"), text(e, "art")) {
            if SITZUNG_ARTEN.contains(&a) {
                sitzungen.entry(s).or_default().push(e);
            }
        }
    }
    for ereignisse in sitzungen.values() {
        let bau = ereignisse
            .iter()
            .any(|e| text(e, "art") == Some("start") && text(e, "modus") == Some("bau"));
        let lektion = ereignisse
            .iter()
            .find_map(|e| text(e, "lektion")?.parse::<Id>().ok());
        let (Some(lektion), false) = (lektion, bau) else {
            continue;
        };
        if verborgen.contains(&lektion) {
            continue;
        }
        let Some(t) = ereignisse.iter().filter_map(|e| zeit(e)).max() else {
            continue;
        };
        let (titel, aufgabe, ziel) = lektions_ziel(g, lektion).unwrap_or_else(|| {
            // The lesson was removed since; the session still happened.
            ("Eine Lektion".to_string(), false, ChronikZiel::Keins)
        });
        let art = if aufgabe {
            ChronikArt::Aufgabe
        } else {
            ChronikArt::Lektion
        };
        out.push(Roh::neu(t, art, titel, ziel));
    }
}

fn tutor(events: &[Event], out: &mut Vec<Roh>) {
    let mut sitzungen: BTreeMap<&str, Vec<&Event>> = BTreeMap::new();
    for e in events {
        if let (Some(s), Some(a)) = (text(e, "sitzung"), text(e, "art")) {
            if a.starts_with("tutor_") {
                sitzungen.entry(s).or_default().push(e);
            }
        }
    }
    for ereignisse in sitzungen.values() {
        let start = ereignisse
            .iter()
            .find(|e| text(e, "art") == Some("tutor_start"));
        // A free chat is talk, not a session worked through, and it can be deleted.
        if start.is_some_and(|e| text(e, "modus") == Some("frei")) {
            continue;
        }
        let Some(t) = ereignisse.iter().filter_map(|e| zeit(e)).max() else {
            continue;
        };
        let titel = start.and_then(|e| text(e, "thema")).unwrap_or_default();
        let titel = if titel.is_empty() { "Tutor" } else { titel };
        out.push(Roh::neu(
            t,
            ChronikArt::Tutor,
            titel.to_string(),
            ChronikZiel::Tutor,
        ));
    }
}

/// Cards count per day: nobody remembers the single card, only that it was a round.
fn karten(events: &[Event], out: &mut Vec<Roh>) {
    let mut tage: BTreeMap<NaiveDate, (DateTime<FixedOffset>, u32)> = BTreeMap::new();
    for e in events {
        if text(e, "art") != Some("review") || text(e, "quelle") == Some("aufgabe") {
            continue;
        }
        let Some(t) = zeit(e) else {
            continue;
        };
        let tag = tage.entry(t.date_naive()).or_insert((t, 0));
        tag.0 = tag.0.max(t);
        tag.1 += 1;
    }
    for (t, n) in tage.into_values() {
        let mut roh = Roh::neu(t, ChronikArt::Karten, String::new(), ChronikZiel::Karten);
        roh.anzahl = n;
        out.push(roh);
    }
}

/// A mock exam at its hand-in; one that still runs or was left at its start.
fn proben(events: &[Event], pruefungen: &[Pruefung], out: &mut Vec<Roh>) {
    let abgabe: BTreeMap<&str, DateTime<FixedOffset>> = events
        .iter()
        .filter(|e| text(e, "art") == Some("probe_abgabe"))
        .filter_map(|e| Some((text(e, "probe")?, zeit(e)?)))
        .collect();
    for (probe, pruefung, start) in probepruefung::probe_ids(events) {
        let p = pruefungen.iter().find(|p| p.id == pruefung);
        let titel = p.map_or_else(|| "Eine Prüfung".to_string(), |p| p.titel.clone());
        let ziel = p
            .and_then(|p| p.fach)
            .map_or(ChronikZiel::Keins, |f| ChronikZiel::Fach {
                fach: f.to_string(),
                thema: None,
                probe: true,
            });
        let fertig = abgabe.get(probe.to_string().as_str()).copied();
        let mut roh = Roh::neu(fertig.unwrap_or(start), ChronikArt::Probe, titel, ziel);
        roh.aktion = Some(
            if fertig.is_some() {
                "abgegeben"
            } else {
                "begonnen"
            }
            .into(),
        );
        out.push(roh);
    }
}

/// Where an object of the vault is shown, by its ID.
type Orte = BTreeMap<String, (String, ChronikZiel)>;

fn orte(vault: &Vault, g: &Gehirn, verborgen: &BTreeSet<Id>) -> Result<Orte> {
    let mut out = Orte::new();
    for k in g.knoten.values() {
        let ziel = ChronikZiel::Knoten { id: k.id };
        out.insert(k.id.to_string(), (k.titel.clone(), ziel));
    }
    for id in g.lektionen.keys() {
        if verborgen.contains(id) {
            continue;
        }
        if let Some((titel, _, ziel)) = lektions_ziel(g, *id) {
            out.insert(id.to_string(), (titel, ziel));
        }
    }
    for typ in [Typ::Fach, Typ::Thema, Typ::Notiz, Typ::Pruefung, Typ::Karte] {
        for o in objekte::list(vault, typ)?.0 {
            let Some(id) = o.id() else {
                continue;
            };
            let fach = o.doc.get_str("fach").map(str::to_string);
            let ziel = match (typ, fach) {
                (Typ::Fach, _) => ChronikZiel::Fach {
                    fach: id.to_string(),
                    thema: None,
                    probe: false,
                },
                (Typ::Notiz, _) => ChronikZiel::Notiz { id },
                (Typ::Thema, Some(fach)) => ChronikZiel::Fach {
                    fach,
                    thema: Some(id.to_string()),
                    probe: false,
                },
                (Typ::Pruefung, Some(fach)) => ChronikZiel::Fach {
                    fach,
                    thema: None,
                    probe: true,
                },
                (_, Some(fach)) => ChronikZiel::Fach {
                    fach,
                    thema: None,
                    probe: false,
                },
                _ => ChronikZiel::Keins,
            };
            out.insert(id.to_string(), (o.titel().to_string(), ziel));
        }
    }
    Ok(out)
}

/// The last part of a path without ID and ending, for what is no object (yet): a proposal, an
/// applet, `ideen.md`.
fn name_aus_pfad(pfad: &str) -> String {
    let datei = pfad
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or(pfad);
    let name = datei.strip_suffix(".md").unwrap_or(datei);
    let name = match name.split_once('-') {
        Some((id, rest)) if id.parse::<Id>().is_ok() => rest,
        _ => name,
    };
    name.replace('-', " ")
}

fn bruecken_zeile(s: &SpurEintrag, t: DateTime<FixedOffset>, orte: &Orte) -> Roh {
    let (titel, ziel) =
        s.id.as_deref()
            .and_then(|id| orte.get(id))
            .cloned()
            .unwrap_or_else(|| {
                let ziel = if s.pfad.starts_with("eingang/") {
                    ChronikZiel::Eingang
                } else {
                    ChronikZiel::Keins
                };
                (name_aus_pfad(&s.pfad), ziel)
            });
    let mut roh = Roh::neu(t, ChronikArt::Bruecke, titel, ziel);
    roh.aktion = Some(s.aktion.clone());
    roh.wer.clone_from(&s.client);
    roh
}

/// The trail, oldest first, in groups of one go.
fn bruecke(spur: &[SpurEintrag], orte: &Orte, out: &mut Vec<Roh>) {
    let mut gruppe: Option<(Roh, String)> = None;
    for s in spur.iter().rev() {
        let Ok(t) = DateTime::parse_from_rfc3339(&s.t) else {
            continue;
        };
        let zeile = bruecken_zeile(s, t, orte);
        gruppe = Some(match gruppe.take() {
            Some((mut g, werkzeug))
                if werkzeug == s.werkzeug
                    && g.aktion == zeile.aktion
                    && g.wer == zeile.wer
                    && (t - g.t).num_minutes() < BRUECKE_FENSTER_MIN =>
            {
                g.anzahl += 1;
                // The newest of a go is what the line names and leads to.
                g.t = t;
                g.titel = zeile.titel;
                g.ziel = zeile.ziel;
                (g, werkzeug)
            }
            Some((g, _)) => {
                out.push(g);
                (zeile, s.werkzeug.clone())
            }
            None => (zeile, s.werkzeug.clone()),
        });
    }
    out.extend(gruppe.map(|(g, _)| g));
}

/// The newest `anzahl` things that happened, newest first. Only reads.
pub fn chronik(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    anzahl: usize,
) -> Result<Vec<ChronikEintrag>> {
    let g = Gehirn::laden(vault)?;
    let gelesen = Gelesen::laden_mit(vault, Sicht::Verlauf)?;
    let spur = bruecke::spur_lesen(vault, usize::MAX)?;

    let verborgen = crate::steuerung::zurueckgehaltene_lektionen(vault)?;
    let mut roh = Vec::new();
    lektionen(&gelesen.sitzungen.events, &g, &verborgen, &mut roh);
    tutor(&gelesen.sitzungen.events, &mut roh);
    karten(&gelesen.reviews.events, &mut roh);
    proben(&gelesen.sitzungen.events, &gelesen.pruefungen, &mut roh);
    bruecke(&spur, &orte(vault, &g, &verborgen)?, &mut roh);

    // What the bridge made is on the list already, with who made it.
    let ueber_bruecke: BTreeSet<&str> = spur
        .iter()
        .filter(|s| s.aktion == "neu")
        .filter_map(|s| s.id.as_deref())
        .collect();
    for n in notizen::liste(vault)?.notizen {
        let id = n.id.to_string();
        let Some(t) = zeit_der_id(n.id, jetzt).filter(|_| !ueber_bruecke.contains(id.as_str()))
        else {
            continue;
        };
        roh.push(Roh::neu(
            t,
            ChronikArt::Notiz,
            n.titel,
            ChronikZiel::Notiz { id: n.id },
        ));
    }
    for b in eingang::knoten::bestaetigte(vault)? {
        let ziel = if g.knoten.contains_key(&b.id) {
            ChronikZiel::Knoten { id: b.id }
        } else {
            ChronikZiel::Keins
        };
        roh.push(Roh::neu(b.t, ChronikArt::Bestaetigt, b.titel, ziel));
    }

    roh.sort_by_key(|r| std::cmp::Reverse(r.t));
    roh.truncate(anzahl);
    Ok(roh
        .into_iter()
        .map(|r| ChronikEintrag {
            t: r.t.to_rfc3339_opts(SecondsFormat::Secs, false),
            art: r.art,
            titel: r.titel,
            anzahl: r.anzahl,
            aktion: r.aktion,
            wer: r.wer,
            ziel: r.ziel,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bruecke::SpurNeu;
    use crate::log;
    use serde_json::json;
    use std::fs;
    use tempfile::TempDir;

    const FACH: &str = "01M61H2D000000000000000F01";
    const THEMA: &str = "01M61H2D000000000000000T01";
    const LEKTION: &str = "01M61H2D000000000000000A01";
    const AUFGABE: &str = "01M61H2D000000000000000A02";
    const PRUEFUNG: &str = "01M61H2D000000000000000P01";
    const PROBE: &str = "01M61H2D000000000000000R01";
    const KNOTEN: &str = "01M61H2D000000000000000K01";
    const NOTIZ: &str = "01M61H2D000000000000000N01";

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-30T12:00:00+01:00").unwrap()
    }

    fn vault() -> (TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        (dir, v)
    }

    fn schreibe(v: &Vault, pfad: &str, text: &str) {
        let p = v.path(pfad);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn logge(v: &Vault, ordner: &str, wert: Value) {
        log::append(&v.path(ordner), "test", wert.as_object().unwrap().clone()).unwrap();
    }

    /// A subject without date, exam or anything else that only a university has.
    fn inhalt(v: &Vault) {
        schreibe(
            v,
            &format!("faecher/{FACH}-f/fach.md"),
            &format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Espresso\n---\n"),
        );
        schreibe(
            v,
            &format!("faecher/{FACH}-f/themen/{THEMA}-t.md"),
            &format!(
                "---\nid: {THEMA}\ntyp: thema\nschema: 1\ntitel: Mahlgrad\nfach: {FACH}\n---\n"
            ),
        );
        for (id, titel, rolle) in [
            (LEKTION, "Mahlen", ""),
            (AUFGABE, "Mahlen üben", "rolle: uebung\n"),
        ] {
            schreibe(
                v,
                &format!("faecher/{FACH}-f/lektionen/{id}-l.md"),
                &format!(
                    "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: {titel}\nfach: {FACH}\nthema: {THEMA}\n{rolle}---\n## Eins {{#s-eins verdeckt_ab=A}}\nText\n"
                ),
            );
        }
        schreibe(
            v,
            &format!("knoten/{KNOTEN}-k.md"),
            &format!("---\nid: {KNOTEN}\ntyp: knoten\nschema: 1\ntitel: Extraktion\n---\n"),
        );
        schreibe(
            v,
            &format!("notizen/{NOTIZ}-n.md"),
            &format!("---\nid: {NOTIZ}\ntyp: notiz\nschema: 1\ntitel: Mein Rezept\n---\nText\n"),
        );
    }

    fn eintrag(l: &[ChronikEintrag], art: ChronikArt) -> &ChronikEintrag {
        l.iter().find(|e| e.art == art).unwrap()
    }

    #[test]
    fn an_empty_vault_has_no_history() {
        let (_d, v) = vault();
        assert!(chronik(&v, jetzt(), 10).unwrap().is_empty());
    }

    #[test]
    fn a_session_is_one_line_at_its_end_and_a_build_is_none() {
        let (_d, v) = vault();
        inhalt(&v);
        for (sitzung, lektion, art, t, modus) in [
            (
                "S1",
                LEKTION,
                "start",
                "2026-11-20T10:00:00+01:00",
                Some("lern"),
            ),
            ("S1", LEKTION, "schritt", "2026-11-20T10:05:00+01:00", None),
            ("S1", LEKTION, "ende", "2026-11-20T10:30:00+01:00", None),
            (
                "S2",
                AUFGABE,
                "start",
                "2026-11-21T10:00:00+01:00",
                Some("lern"),
            ),
            (
                "S3",
                LEKTION,
                "start",
                "2026-11-22T10:00:00+01:00",
                Some("bau"),
            ),
        ] {
            logge(
                &v,
                "sitzungen",
                json!({"art": art, "sitzung": sitzung, "lektion": lektion, "t": t, "modus": modus}),
            );
        }
        let l = chronik(&v, jetzt(), 10).unwrap();
        let lektion = eintrag(&l, ChronikArt::Lektion);
        assert_eq!(lektion.t, "2026-11-20T10:30:00+01:00");
        assert_eq!(lektion.titel, "Mahlen");
        assert_eq!(
            lektion.ziel,
            ChronikZiel::Lektion {
                lektion: LEKTION.parse().unwrap(),
                thema: Some(THEMA.parse().unwrap()),
                titel: "Mahlen".into(),
            }
        );
        assert_eq!(eintrag(&l, ChronikArt::Aufgabe).titel, "Mahlen üben");
        assert_eq!(
            l.iter().filter(|e| e.art == ChronikArt::Lektion).count(),
            1,
            "the build session stays out"
        );
    }

    #[test]
    fn cards_count_per_day_and_a_rated_task_is_no_card() {
        let (_d, v) = vault();
        for (t, quelle) in [
            ("2026-11-20T10:00:00+01:00", "karte"),
            ("2026-11-20T18:00:00+01:00", "karte"),
            ("2026-11-20T19:00:00+01:00", "aufgabe"),
            ("2026-11-21T09:00:00+01:00", "karte"),
        ] {
            logge(
                &v,
                "reviews",
                json!({"art": "review", "karte": KNOTEN, "note": 3, "quelle": quelle, "t": t}),
            );
        }
        let l = chronik(&v, jetzt(), 10).unwrap();
        assert_eq!(l.len(), 2);
        assert_eq!(l[0].anzahl, 1);
        assert_eq!(l[1].anzahl, 2);
        assert_eq!(l[1].t, "2026-11-20T18:00:00+01:00");
        assert_eq!(l[0].ziel, ChronikZiel::Karten);
    }

    #[test]
    fn a_tutor_session_keeps_its_topic() {
        let (_d, v) = vault();
        logge(
            &v,
            "sitzungen",
            json!({"art": "tutor_start", "sitzung": "S1", "thema": "Bandlücke", "t": "2026-11-20T10:00:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art": "tutor_ende", "sitzung": "S1", "t": "2026-11-20T10:20:00+01:00"}),
        );
        let l = chronik(&v, jetzt(), 10).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].titel, "Bandlücke");
        assert_eq!(l[0].t, "2026-11-20T10:20:00+01:00");
        assert_eq!(l[0].ziel, ChronikZiel::Tutor);
    }

    #[test]
    fn a_mock_exam_shows_at_its_hand_in_and_leads_to_its_subject() {
        let (_d, v) = vault();
        inhalt(&v);
        schreibe(
            &v,
            &format!("faecher/{FACH}-f/pruefungen/{PRUEFUNG}-p.md"),
            &format!(
                "---\nid: {PRUEFUNG}\ntyp: pruefung\nschema: 1\ntitel: Barista-Test\nfach: {FACH}\nart: uebung\ndauer: 30\nmax: 10\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n---\n"
            ),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art": "probe_start", "probe": PROBE, "pruefung": PRUEFUNG, "limit_min": 30, "t": "2026-11-20T10:00:00+01:00"}),
        );
        let l = chronik(&v, jetzt(), 10).unwrap();
        let p = eintrag(&l, ChronikArt::Probe);
        assert_eq!(p.aktion.as_deref(), Some("begonnen"));
        assert_eq!(p.titel, "Barista-Test");

        logge(
            &v,
            "sitzungen",
            json!({"art": "probe_abgabe", "probe": PROBE, "t": "2026-11-20T10:25:00+01:00"}),
        );
        let l = chronik(&v, jetzt(), 10).unwrap();
        let p = eintrag(&l, ChronikArt::Probe);
        assert_eq!(p.aktion.as_deref(), Some("abgegeben"));
        assert_eq!(p.t, "2026-11-20T10:25:00+01:00");
        assert_eq!(
            p.ziel,
            ChronikZiel::Fach {
                fach: FACH.into(),
                thema: None,
                probe: true
            }
        );
    }

    #[test]
    fn a_new_note_comes_with_the_time_of_its_id() {
        let (_d, v) = vault();
        inhalt(&v);
        let l = chronik(&v, jetzt(), 10).unwrap();
        let n = eintrag(&l, ChronikArt::Notiz);
        assert_eq!(n.titel, "Mein Rezept");
        assert_eq!(
            n.ziel,
            ChronikZiel::Notiz {
                id: NOTIZ.parse().unwrap()
            }
        );
    }

    fn spur(v: &Vault, t: &str, id: &str, pfad: &str, aktion: &str, client: &str) {
        logge(
            v,
            "bruecke",
            json!({
                "art": "mcp_schreiben", "t": t, "werkzeug": "x_schreiben", "aktion": aktion,
                "pfad": pfad, "id": id, "client": client,
            }),
        );
    }

    #[test]
    fn writes_of_one_go_are_one_line_and_lead_to_the_newest() {
        let (_d, v) = vault();
        inhalt(&v);
        spur(
            &v,
            "2026-11-20T10:00:00+01:00",
            THEMA,
            "faecher/t.md",
            "geaendert",
            "Claude",
        );
        spur(
            &v,
            "2026-11-20T10:10:00+01:00",
            LEKTION,
            "faecher/l.md",
            "geaendert",
            "Claude",
        );
        // Another client, and later the first one again: each its own line.
        spur(
            &v,
            "2026-11-20T10:11:00+01:00",
            THEMA,
            "faecher/t.md",
            "geaendert",
            "Gemini",
        );
        spur(
            &v,
            "2026-11-20T12:00:00+01:00",
            FACH,
            "faecher/f.md",
            "geaendert",
            "Claude",
        );

        let l: Vec<ChronikEintrag> = chronik(&v, jetzt(), 10)
            .unwrap()
            .into_iter()
            .filter(|e| e.art == ChronikArt::Bruecke)
            .collect();
        assert_eq!(l.len(), 3);
        let gruppe = l.last().unwrap();
        assert_eq!(gruppe.anzahl, 2);
        assert_eq!(gruppe.titel, "Mahlen");
        assert_eq!(gruppe.t, "2026-11-20T10:10:00+01:00");
        assert!(matches!(gruppe.ziel, ChronikZiel::Lektion { .. }));
        assert_eq!(gruppe.wer.as_deref(), Some("Claude"));
        assert_eq!(
            l[1].ziel,
            ChronikZiel::Fach {
                fach: FACH.into(),
                thema: Some(THEMA.into()),
                probe: false
            }
        );
    }

    #[test]
    fn a_proposal_and_an_unknown_file_still_get_a_name() {
        let (_d, v) = vault();
        bruecke::spur_anhaengen(
            &v,
            &SpurNeu {
                werkzeug: "knoten_vorschlagen".into(),
                aktion: "neu".into(),
                pfad: format!("eingang/knoten/{KNOTEN}-bloch-wellen.md"),
                id: Some(KNOTEN.into()),
                ..SpurNeu::default()
            },
        )
        .unwrap();
        bruecke::spur_anhaengen(
            &v,
            &SpurNeu {
                werkzeug: "applet_schreiben".into(),
                aktion: "geaendert".into(),
                pfad: "applets/feder/".into(),
                id: Some("feder".into()),
                ..SpurNeu::default()
            },
        )
        .unwrap();
        let l = chronik(&v, chrono::Local::now().fixed_offset(), 10).unwrap();
        assert_eq!(l.len(), 2);
        let vorschlag = l.iter().find(|e| e.ziel == ChronikZiel::Eingang).unwrap();
        assert_eq!(vorschlag.titel, "bloch wellen");
        let applet = l.iter().find(|e| e.ziel == ChronikZiel::Keins).unwrap();
        assert_eq!(applet.titel, "feder");
    }

    #[test]
    fn what_the_bridge_made_is_not_listed_twice() {
        let (_d, v) = vault();
        inhalt(&v);
        spur(
            &v,
            "2026-11-20T10:00:00+01:00",
            NOTIZ,
            "notizen/n.md",
            "neu",
            "Claude",
        );
        let l = chronik(&v, jetzt(), 10).unwrap();
        assert!(!l.iter().any(|e| e.art == ChronikArt::Notiz));
        let b = eintrag(&l, ChronikArt::Bruecke);
        assert_eq!(b.titel, "Mein Rezept");
        assert_eq!(
            b.ziel,
            ChronikZiel::Notiz {
                id: NOTIZ.parse().unwrap()
            }
        );
    }

    #[test]
    fn a_confirmed_proposal_leads_to_its_node() {
        let (_d, v) = vault();
        inhalt(&v);
        schreibe(
            &v,
            &format!("{}/{KNOTEN}-k.md", eingang::knoten::ABLAGE),
            &format!(
                "---\nid: {KNOTEN}\ntyp: knoten\nschema: 1\ntitel: Extraktion\nuebernommen: 2026-11-20T10:00:00+01:00\n---\n"
            ),
        );
        schreibe(
            &v,
            &format!("{}/01M61H2D000000000000000K02-k.md", eingang::knoten::ABLAGE),
            "---\nid: 01M61H2D000000000000000K02\ntyp: knoten\nschema: 1\ntitel: Weg\nabgelehnt: 2026-11-21T10:00:00+01:00\n---\n",
        );
        let l = chronik(&v, jetzt(), 10).unwrap();
        let b = eintrag(&l, ChronikArt::Bestaetigt);
        assert_eq!(b.titel, "Extraktion");
        assert_eq!(
            b.ziel,
            ChronikZiel::Knoten {
                id: KNOTEN.parse().unwrap()
            }
        );
        assert_eq!(
            l.iter().filter(|e| e.art == ChronikArt::Bestaetigt).count(),
            1,
            "a rejected proposal did not happen to the brain"
        );
    }

    #[test]
    fn newest_comes_first_and_the_list_has_an_end() {
        let (_d, v) = vault();
        for tag in 1..=9 {
            logge(
                &v,
                "reviews",
                json!({"art": "review", "karte": KNOTEN, "note": 3, "t": format!("2026-11-0{tag}T10:00:00+01:00")}),
            );
        }
        let l = chronik(&v, jetzt(), 3).unwrap();
        assert_eq!(l.len(), 3);
        assert!(l[0].t.starts_with("2026-11-09"));
        assert!(l[2].t.starts_with("2026-11-07"));
    }

    #[test]
    fn a_broken_time_costs_only_its_line() {
        let (_d, v) = vault();
        let pfad = v.path("reviews/test-2026-11.jsonl");
        fs::create_dir_all(pfad.parent().unwrap()).unwrap();
        fs::write(
            pfad,
            "{\"art\":\"review\",\"t\":\"gestern\"}\n{\"art\":\"review\",\"t\":\"2026-11-02T10:00:00+01:00\"}\n",
        )
        .unwrap();
        let l = chronik(&v, jetzt(), 10).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].anzahl, 1);
    }

    #[test]
    fn chronik_hides_sessions_of_held_back_exam_lessons() {
        let (_d, v) = vault();
        inhalt(&v);
        schreibe(
            &v,
            &format!("faecher/{FACH}-f/pruefungen/{PRUEFUNG}-p.md"),
            &format!(
                "---\nid: {PRUEFUNG}\ntyp: pruefung\nschema: 1\ntitel: Geheim\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: [{AUFGABE}]\n---\n"
            ),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art": "start", "sitzung": "S-OFFEN", "lektion": LEKTION, "t": "2026-11-20T10:00:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art": "start", "sitzung": "S-GEHEIM", "lektion": AUFGABE, "t": "2026-11-21T10:00:00+01:00"}),
        );
        let l = chronik(&v, jetzt(), 20).unwrap();
        assert!(l.iter().any(|e| matches!(
            e.ziel,
            ChronikZiel::Lektion { lektion, .. } if lektion == LEKTION.parse().unwrap()
        )));
        assert!(!l.iter().any(|e| matches!(
            e.ziel,
            ChronikZiel::Lektion { lektion, .. } if lektion == AUFGABE.parse().unwrap()
        )));
    }
}
