//! The writing coach's log `schreiben/` (`docs/format/schreiben.md`): writing events, and what
//! is computed from them (own words, words to practise, last opened texts). Nothing of it is
//! stored elsewhere (rule 7).

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::normal;
use crate::error::{Error, Result};
use crate::log;
use crate::{Id, Vault};

pub(crate) const LOG_DIR: &str = "schreiben";

/// The coach level of a session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibStufe.ts", rename = "SchreibStufe")
)]
#[serde(rename_all = "snake_case")]
pub enum Stufe {
    Aus,
    Woerter,
    Saetze,
}

/// Where a point of the assignment stands after „Überdenken“.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "SchreibPunktStand.ts",
        rename = "SchreibPunktStand"
    )
)]
#[serde(rename_all = "snake_case")]
pub enum PunktStand {
    Erfuellt,
    Offen,
    Unklar,
}

/// The AI's verdict on one point: the point by its text, and a short question instead of a
/// solution.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "SchreibPunktUrteil.ts",
        rename = "SchreibPunktUrteil"
    )
)]
pub struct PunktUrteil {
    pub punkt: String,
    pub stand: PunktStand,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub frage: Option<String>,
}

/// One event of the log, as the app hands it over. `t` and `geraet` are added on writing; the
/// counts of `auftrag_geprueft` are computed from `punkte`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibEreignis.ts", rename = "SchreibEreignis")
)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum Ereignis {
    #[serde(rename = "schreib_sitzung")]
    Sitzung {
        notiz: Id,
        dauer_s: u32,
        woerter_vorher: u32,
        woerter_nachher: u32,
        stufe: Stufe,
    },
    Schreibfehler {
        notiz: Id,
        falsch: String,
        richtig: String,
        versuche: u32,
        loesung_gezeigt: bool,
        /// Put in by the coach in the stage „Schnell“ (SW2), not by his own hand: „Üben“ counts it
        /// apart. Missing in older lines.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        schnell: bool,
    },
    /// He switched the stage „Schnell“ on for this text (SW2): from here the coach corrects itself.
    SchnellAn {
        notiz: Id,
    },
    Ueberdacht {
        notiz: Id,
        anmerkungen: u32,
        vorschlaege: u32,
        angenommen: u32,
        abgelehnt: u32,
        selbst_geloest: u32,
    },
    /// `stand` is the stand of the text the AI read (`notizen::lesen`), so a verdict belongs to
    /// one version of the text. Optional only for lines written by hand.
    AuftragGeprueft {
        notiz: Id,
        auftrag: Id,
        punkte: Vec<PunktUrteil>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        stand: Option<String>,
    },
    /// His Ja or Nein to a word the stage „Sätze“ would move (SW1), in normal writing too.
    WortVorschlag {
        notiz: Id,
        wort: String,
        angenommen: bool,
    },
    EigenesWort {
        wort: String,
    },
    /// One word asked in „Üben“ (UI5b): `richtig` as it was shown, `gewusst` when he typed it right
    /// from memory. Not tied to a text.
    WortGeuebt {
        richtig: String,
        gewusst: bool,
    },
    EigenesWortWeg {
        wort: String,
    },
}

fn leer(s: &str) -> bool {
    normal(s).is_empty()
}

fn pruefe(e: &Ereignis) -> Result<()> {
    let fehler = |m: &str| Err(Error::Rejected(m.into()));
    match e {
        Ereignis::Schreibfehler {
            falsch,
            richtig,
            versuche,
            ..
        } => {
            if leer(falsch) || leer(richtig) {
                return fehler("schreibfehler needs 'falsch' and 'richtig'");
            }
            if *versuche == 0 {
                return fehler("schreibfehler: 'versuche' is at least 1");
            }
        }
        Ereignis::AuftragGeprueft { punkte, .. } => {
            if punkte.iter().any(|p| leer(&p.punkt)) {
                return fehler("auftrag_geprueft: every point needs its text");
            }
        }
        Ereignis::EigenesWort { wort }
        | Ereignis::EigenesWortWeg { wort }
        | Ereignis::WortVorschlag { wort, .. }
        | Ereignis::WortGeuebt { richtig: wort, .. } => {
            if leer(wort) {
                return fehler("the word is empty");
            }
        }
        Ereignis::Sitzung { .. } | Ereignis::Ueberdacht { .. } | Ereignis::SchnellAn { .. } => {}
    }
    Ok(())
}

/// Appends the event to `schreiben/`. Texts are trimmed; `auftrag_geprueft` gets its counts.
pub fn eintragen(vault: &Vault, ereignis: &Ereignis) -> Result<()> {
    pruefe(ereignis)?;
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let mut e = ereignis.clone();
    match &mut e {
        Ereignis::Schreibfehler {
            falsch, richtig, ..
        } => {
            *falsch = falsch.trim().to_string();
            *richtig = richtig.trim().to_string();
        }
        Ereignis::EigenesWort { wort }
        | Ereignis::EigenesWortWeg { wort }
        | Ereignis::WortVorschlag { wort, .. }
        | Ereignis::WortGeuebt { richtig: wort, .. } => {
            *wort = wort.trim().to_string();
        }
        Ereignis::AuftragGeprueft { punkte, .. } => {
            for p in punkte {
                p.punkt = p.punkt.trim().to_string();
            }
        }
        _ => {}
    }
    let Value::Object(mut map) = serde_json::to_value(&e)? else {
        unreachable!("a tagged enum serializes to an object")
    };
    if let Ereignis::AuftragGeprueft { punkte, .. } = &e {
        let zahl = |s: PunktStand| punkte.iter().filter(|p| p.stand == s).count();
        map.insert("erfuellt".into(), zahl(PunktStand::Erfuellt).into());
        map.insert("offen".into(), zahl(PunktStand::Offen).into());
        map.insert("unklar".into(), zahl(PunktStand::Unklar).into());
    }
    log::append(&vault.path(LOG_DIR), &device, map)?;
    Ok(())
}

/// All readable events of the log, oldest first; for equal `t` the later line comes later.
/// Unknown kinds and broken lines are passed over (rule 6).
pub(crate) fn alle(vault: &Vault) -> Result<Vec<Ereignis>> {
    let gelesen = log::read_shared(&vault.path(LOG_DIR))?;
    Ok(gelesen
        .events
        .iter()
        .filter_map(|e| serde_json::from_value(Value::Object(e.clone())).ok())
        .collect())
}

fn eigene_aus(ereignisse: &[Ereignis]) -> HashSet<String> {
    let mut out = HashSet::new();
    for e in ereignisse {
        match e {
            Ereignis::EigenesWort { wort } => {
                out.insert(normal(wort));
            }
            Ereignis::EigenesWortWeg { wort } => {
                out.remove(&normal(wort));
            }
            _ => {}
        }
    }
    out
}

/// The own words, normalized like the word list (`normal`): per word the latest event wins.
pub fn eigene_woerter(vault: &Vault) -> Result<HashSet<String>> {
    Ok(eigene_aus(&alle(vault)?))
}

/// A word to practise: how it was written, how it is right, how often, and how often only with
/// the solution shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibUebWort.ts", rename = "SchreibUebWort")
)]
pub struct UebWort {
    pub falsch: String,
    pub richtig: String,
    pub mal: u32,
    pub mit_loesung: u32,
    /// How often the coach put it right itself in the stage „Schnell“; not in `mal` (SW2).
    pub schnell: u32,
    /// Right from memory in „Üben“ in a row since the last time it was written wrong (UI5b).
    pub geuebt: u32,
}

/// Right from memory this often in a row since the last mistake: the word leaves the list (UI5b).
/// Twice, so one lucky guess only moves it to the back.
pub const GEUEBT_RAUS: u32 = 2;

fn ueben_aus(ereignisse: &[Ereignis]) -> Vec<UebWort> {
    let mut je: HashMap<(String, String), (u32, u32, u32)> = HashMap::new();
    // Per right spelling: right from memory in a row since the last mistake (the log is in order).
    let mut reihe: HashMap<String, u32> = HashMap::new();
    for e in ereignisse {
        match e {
            Ereignis::Schreibfehler {
                falsch,
                richtig,
                loesung_gezeigt,
                schnell,
                ..
            } => {
                let z = je.entry((normal(falsch), normal(richtig))).or_default();
                if *schnell {
                    z.2 += 1;
                } else {
                    z.0 += 1;
                    z.1 += u32::from(*loesung_gezeigt);
                }
                reihe.insert(normal(richtig), 0);
            }
            Ereignis::WortGeuebt { richtig, gewusst } => {
                let r = reihe.entry(normal(richtig)).or_default();
                *r = if *gewusst { *r + 1 } else { 0 };
            }
            _ => {}
        }
    }
    let mut out: Vec<UebWort> = je
        .into_iter()
        .map(|((falsch, richtig), (mal, mit_loesung, schnell))| UebWort {
            geuebt: reihe.get(&richtig).copied().unwrap_or(0),
            falsch,
            richtig,
            mal,
            mit_loesung,
            schnell,
        })
        .filter(|w| w.geuebt < GEUEBT_RAUS)
        .collect();
    // Practised words go to the back; among the rest the most frequent first.
    out.sort_by(|a, b| {
        a.geuebt
            .cmp(&b.geuebt)
            .then_with(|| (b.mal, b.mit_loesung, b.schnell).cmp(&(a.mal, a.mit_loesung, a.schnell)))
            .then_with(|| a.falsch.cmp(&b.falsch))
            .then_with(|| a.richtig.cmp(&b.richtig))
    });
    out
}

/// The list „Üben“ (feature 7): every misspelling with its right spelling, most frequent first;
/// what was practised moves to the back, and leaves after `GEUEBT_RAUS` right in a row (UI5b).
pub fn ueben(vault: &Vault) -> Result<Vec<UebWort>> {
    Ok(ueben_aus(&alle(vault)?))
}

fn zuletzt_aus(ereignisse: &[Ereignis]) -> Vec<Id> {
    let mut out = Vec::new();
    for e in ereignisse.iter().rev() {
        if let Ereignis::Sitzung { notiz, .. } = e {
            if !out.contains(notiz) {
                out.push(*notiz);
            }
        }
    }
    out
}

/// The texts of the latest `schreib_sitzung`, newest first, each once.
pub fn zuletzt(vault: &Vault) -> Result<Vec<Id>> {
    Ok(zuletzt_aus(&alle(vault)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("tower").unwrap();
        (dir, v)
    }

    fn fehler(falsch: &str, richtig: &str, loesung: bool) -> Ereignis {
        Ereignis::Schreibfehler {
            notiz: Id::new(),
            falsch: falsch.into(),
            richtig: richtig.into(),
            versuche: 1,
            loesung_gezeigt: loesung,
            schnell: false,
        }
    }

    fn zeilen(v: &Vault) -> Vec<serde_json::Map<String, Value>> {
        log::read_all(&v.path(LOG_DIR)).unwrap().events
    }

    #[test]
    fn writes_the_format_of_the_spec() {
        let (_d, v) = vault();
        eintragen(&v, &fehler(" Stopuhr ", "Stoppuhr", false)).unwrap();
        let z = &zeilen(&v)[0];
        assert_eq!(z["art"], "schreibfehler");
        assert_eq!(z["falsch"], "Stopuhr");
        assert_eq!(z["geraet"], "tower");
        assert_eq!(z["versuche"], 1);
        assert!(z.contains_key("t"));
        let n = Id::new();
        eintragen(
            &v,
            &Ereignis::Sitzung {
                notiz: n,
                dauer_s: 60,
                woerter_vorher: 3,
                woerter_nachher: 9,
                stufe: Stufe::Woerter,
            },
        )
        .unwrap();
        let z = &zeilen(&v)[1];
        assert_eq!(z["art"], "schreib_sitzung");
        assert_eq!(z["stufe"], "woerter");
        assert_eq!(z["notiz"], n.to_string());
        // Ja or Nein to a word move (SW1), also outside „Überdenken“; an empty word is refused.
        let w = |wort: &str, angenommen| Ereignis::WortVorschlag {
            notiz: n,
            wort: wort.into(),
            angenommen,
        };
        eintragen(&v, &w(" gestern ", true)).unwrap();
        let z = &zeilen(&v)[2];
        assert_eq!(z["art"], "wort_vorschlag");
        assert_eq!(z["wort"], "gestern");
        assert_eq!(z["angenommen"], true);
        assert!(eintragen(&v, &w("  ", false)).is_err());
    }

    #[test]
    fn a_check_of_the_assignment_carries_its_counts() {
        let (_d, v) = vault();
        let urteil = |p: &str, s| PunktUrteil {
            punkt: p.into(),
            stand: s,
            frage: None,
        };
        eintragen(
            &v,
            &Ereignis::AuftragGeprueft {
                notiz: Id::new(),
                auftrag: Id::new(),
                punkte: vec![
                    urteil("A", PunktStand::Erfuellt),
                    urteil("B", PunktStand::Offen),
                    urteil("C", PunktStand::Offen),
                ],
                stand: Some("abc".into()),
            },
        )
        .unwrap();
        let z = &zeilen(&v)[0];
        assert_eq!(
            (&z["erfuellt"], &z["offen"], &z["unklar"]),
            (&1.into(), &2.into(), &0.into())
        );
        assert_eq!(z["stand"], "abc");
        assert!(z["punkte"][0].get("frage").is_none());
    }

    #[test]
    fn rejects_what_makes_no_sense() {
        let (_d, v) = vault();
        assert!(eintragen(&v, &fehler(" ", "x", false)).is_err());
        let mut e = fehler("a", "b", false);
        if let Ereignis::Schreibfehler { versuche, .. } = &mut e {
            *versuche = 0;
        }
        assert!(eintragen(&v, &e).is_err());
        assert!(eintragen(&v, &Ereignis::EigenesWort { wort: "  ".into() }).is_err());
        assert!(zeilen(&v).is_empty());
    }

    #[test]
    fn own_words_latest_wins_normalized() {
        let (_d, v) = vault();
        let wort = |w: &str| Ereignis::EigenesWort { wort: w.into() };
        let weg = |w: &str| Ereignis::EigenesWortWeg { wort: w.into() };
        // NFD „Schrödinger“ and NFC are one word.
        eintragen(&v, &wort("Schro\u{308}dinger")).unwrap();
        eintragen(&v, &wort("Hamiltonian")).unwrap();
        eintragen(&v, &weg(" Hamiltonian")).unwrap();
        let eigene = eigene_woerter(&v).unwrap();
        assert!(eigene.contains("Schrödinger"));
        assert!(!eigene.contains("Hamiltonian"));
        eintragen(&v, &weg("Schrödinger")).unwrap();
        assert!(eigene_woerter(&v).unwrap().is_empty());
    }

    #[test]
    fn same_time_the_later_line_wins() {
        let (_d, v) = vault();
        let dir = v.path(LOG_DIR);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("tower-2026-12.jsonl"),
            concat!(
                r#"{"art":"eigenes_wort","geraet":"tower","t":"2026-12-04T10:00:00+01:00","wort":"Ket"}"#,
                "\n",
                r#"{"art":"eigenes_wort_weg","geraet":"tower","t":"2026-12-04T10:00:00+01:00","wort":"Ket"}"#,
                "\nkaputt\n",
                r#"{"art":"neu_unbekannt","t":"2026-12-04T10:00:00+01:00"}"#,
                "\n",
            ),
        )
        .unwrap();
        assert!(eigene_woerter(&v).unwrap().is_empty());
    }

    #[test]
    fn practice_list_counts_pairs_most_first() {
        let (_d, v) = vault();
        eintragen(&v, &fehler("Stopuhr", "Stoppuhr", false)).unwrap();
        eintragen(&v, &fehler("Rythmus", "Rhythmus", true)).unwrap();
        eintragen(&v, &fehler("Rythmus ", "Rhythmus", false)).unwrap();
        assert_eq!(
            ueben(&v).unwrap(),
            vec![
                UebWort {
                    falsch: "Rythmus".into(),
                    richtig: "Rhythmus".into(),
                    mal: 2,
                    mit_loesung: 1,
                    schnell: 0,
                    geuebt: 0
                },
                UebWort {
                    falsch: "Stopuhr".into(),
                    richtig: "Stoppuhr".into(),
                    mal: 1,
                    mit_loesung: 0,
                    schnell: 0,
                    geuebt: 0
                },
            ]
        );
    }

    /// SW2: a word the coach put right in the stage „Schnell“ is counted apart, not as his own
    /// mistake; the switch itself is logged, and older lines without `schnell` still read.
    #[test]
    fn words_put_right_in_the_fast_stage_count_apart() {
        let (_d, v) = vault();
        let notiz = Id::new();
        eintragen(&v, &Ereignis::SchnellAn { notiz }).unwrap();
        eintragen(&v, &fehler("Stopuhr", "Stoppuhr", false)).unwrap();
        let mut schnell = fehler("Stopuhr", "Stoppuhr", true);
        if let Ereignis::Schreibfehler { schnell: s, .. } = &mut schnell {
            *s = true;
        }
        eintragen(&v, &schnell).unwrap();
        let z = zeilen(&v);
        assert_eq!(z[0]["art"], "schnell_an");
        assert!(!z[1].contains_key("schnell"), "only set when true");
        assert_eq!(z[2]["schnell"], true);
        let u = ueben(&v).unwrap();
        assert_eq!((u[0].mal, u[0].mit_loesung, u[0].schnell), (1, 0, 1));
    }

    /// UI5b: practising writes a line; right from memory moves the word back, twice in a row takes
    /// it out, a miss or a new mistake starts over.
    #[test]
    fn practising_moves_words_back_and_out() {
        let (_d, v) = vault();
        let geuebt = |w: &str, gewusst| Ereignis::WortGeuebt {
            richtig: w.into(),
            gewusst,
        };
        eintragen(&v, &fehler("Stopuhr", "Stoppuhr", false)).unwrap();
        eintragen(&v, &fehler("Stopuhr", "Stoppuhr", false)).unwrap();
        eintragen(&v, &fehler("dan", "dann", false)).unwrap();
        let reihe = |v: &Vault| {
            ueben(v)
                .unwrap()
                .into_iter()
                .map(|w| (w.richtig, w.geuebt))
                .collect::<Vec<_>>()
        };
        assert_eq!(reihe(&v), [("Stoppuhr".into(), 0), ("dann".into(), 0)]);
        eintragen(&v, &geuebt(" Stoppuhr ", true)).unwrap();
        let z = &zeilen(&v)[3];
        assert_eq!(
            (&z["art"], &z["richtig"], &z["gewusst"]),
            (&"wort_geuebt".into(), &"Stoppuhr".into(), &true.into())
        );
        assert_eq!(reihe(&v), [("dann".into(), 0), ("Stoppuhr".into(), 1)]);
        // A miss starts over.
        eintragen(&v, &geuebt("Stoppuhr", false)).unwrap();
        assert_eq!(reihe(&v), [("Stoppuhr".into(), 0), ("dann".into(), 0)]);
        eintragen(&v, &geuebt("Stoppuhr", true)).unwrap();
        eintragen(&v, &geuebt("Stoppuhr", true)).unwrap();
        assert_eq!(reihe(&v), [("dann".into(), 0)]);
        // Written wrong again: back in the list, from the start.
        eintragen(&v, &fehler("Stopuhr", "Stoppuhr", true)).unwrap();
        assert_eq!(reihe(&v), [("Stoppuhr".into(), 0), ("dann".into(), 0)]);
        assert!(eintragen(&v, &geuebt(" ", true)).is_err());
    }

    #[test]
    fn last_opened_newest_first_once() {
        let (a, b) = (Id::new(), Id::new());
        let s = |n| Ereignis::Sitzung {
            notiz: n,
            dauer_s: 1,
            woerter_vorher: 0,
            woerter_nachher: 0,
            stufe: Stufe::Aus,
        };
        assert_eq!(zuletzt_aus(&[s(a), s(b), s(a)]), vec![a, b]);
    }

    #[test]
    fn empty_vault_has_nothing() {
        let (_d, v) = vault();
        assert!(ueben(&v).unwrap().is_empty());
        assert!(zuletzt(&v).unwrap().is_empty());
    }
}
