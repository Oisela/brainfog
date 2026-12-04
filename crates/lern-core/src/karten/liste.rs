//! The cards of a subject as a list, to look one up and open it (`docs/format/karten.md`).
//!
//! Locked cards are in it: changing a card is not being asked it. The lock itself stays where it
//! is, a filter on the way into a round or a test, so nothing here frees a card. Only what can
//! be asked is listed (variants too, the chain asks them), plus the traps of a topic, which show on the back of its cards. A card the
//! export dropped (`verwaist`) is asked by nothing and has no place here.
//!
//! Since 0.8.20 each row carries its FSRS state (due day, shaky), variants are in it, and
//! [`ordnen`] sorts and filters it for the buttons above the list.

use std::collections::BTreeSet;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use super::{
    alle_eintraege, datei_lesen, reviews, schlechte, stand_berechnen, text, verwaist, DateiInhalt,
    Karte, KartenArt, KartenStand, ART_FALLEN, ART_VARIANTE,
};
use crate::error::{Error, Result};
use crate::fsrs::HARD;
use crate::objekte::{self, Typ};
use crate::{uebersicht, Vault};

/// `klasse` of variants: after the quick cards, the chain asks them.
const KLASSE_VARIANTE: u8 = 4;
/// `klasse` of the traps of a topic: behind everything that can be asked.
const KLASSE_FALLEN: u8 = 5;

/// One card of the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenZeile.ts"))]
pub struct KartenZeile {
    /// As the editor takes it: `karte` in the log, for traps the file ID.
    pub id: String,
    /// `mc`, `formel`, `begriff`, `groessenordnung`, `verwechslung`, `variante` or `fallen`.
    pub art: String,
    /// The front; for variants and traps the title of the file.
    pub frage: String,
    /// Question, options and answer in one line, to search in.
    pub suchtext: String,
    pub thema: Option<String>,
    pub thema_titel: Option<String>,
    /// Has no known topic, so it is never asked. Traps are never asked, so never locked.
    pub gesperrt: bool,
    /// Changed in the app, the import leaves it alone.
    pub bearbeitet: bool,
    /// The day it is due, from `reviews/`; `None` if never reviewed (and for traps).
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub faellig_am: Option<NaiveDate>,
    /// The last grade was "Wusste ich nicht" or "Mit Mühe".
    pub wackelig: bool,
}

/// Order of the list, the button "Sortiert" (`docs/format/karten.md`, "Karten-Liste").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Sortierung {
    /// Due day first, then never reviewed, then what is never asked (traps, locked).
    Faellig,
    /// The order of the topics, as [`liste`] gives it.
    Thema,
    /// Shaky cards first, each part in the order of `Faellig`.
    Wackelig,
    /// Newest card first, by its ULID.
    Neueste,
}

fn zeit_rang(z: &KartenZeile) -> (u8, Option<NaiveDate>) {
    match z.faellig_am {
        _ if z.gesperrt || z.art == ART_FALLEN => (2, None),
        Some(tag) => (0, Some(tag)),
        None => (1, None),
    }
}

/// The ULID of a card; a pair `v-<id>-<id>` is as new as its newer node.
fn ulid(z: &KartenZeile) -> &str {
    z.id.rsplit('-').next().unwrap_or(&z.id)
}

/// Filter value for the cards that ask for the approach: today only variants have `:::ansatz`.
pub const ZEIGEN_ANSATZ: &str = "ansatz";

/// Sorts and filters rows of [`liste`]: only `art` if given. Ties keep the order of the topics.
pub fn ordnen(
    mut zeilen: Vec<KartenZeile>,
    nach: Sortierung,
    art: Option<&str>,
) -> Vec<KartenZeile> {
    if let Some(art) = art {
        let ansatz = art == ZEIGEN_ANSATZ;
        zeilen.retain(|z| z.art == art || (ansatz && z.art == ART_VARIANTE));
    }
    match nach {
        Sortierung::Thema => {}
        Sortierung::Faellig => zeilen.sort_by_key(zeit_rang),
        Sortierung::Wackelig => zeilen.sort_by_key(|z| (!z.wackelig, zeit_rang(z))),
        Sortierung::Neueste => zeilen.sort_by(|a, b| ulid(b).cmp(ulid(a))),
    }
    zeilen
}

fn wackelig(s: Option<&KartenStand>) -> bool {
    s.is_some_and(|s| s.letzte_note <= HARD)
}

fn art_name(art: KartenArt) -> &'static str {
    match art {
        KartenArt::Formel => "formel",
        KartenArt::Begriff => "begriff",
        KartenArt::Groessenordnung => "groessenordnung",
        KartenArt::Verwechslung => "verwechslung",
        KartenArt::Mc => "mc",
    }
}

fn suchtext(k: &Karte) -> String {
    let mut teile = vec![k.frage.as_str()];
    teile.extend(k.optionen.iter().map(|o| o.text.as_str()));
    teile.push(k.antwort.as_str());
    teile.join(" ")
}

/// All cards of a subject, in the order of its topics. Fails for a subject that does not exist.
pub fn liste(vault: &Vault, fach_id: &str, heute: NaiveDate) -> Result<Vec<KartenZeile>> {
    let Some(themen) = uebersicht::themen_des_fachs(vault, fach_id)? else {
        return Err(Error::Rejected("Dieses Fach gibt es nicht.".into()));
    };
    let themen: BTreeSet<String> = themen.into_iter().map(|t| t.id).collect();
    let gehoert_dazu = |fach: Option<&str>, thema: Option<&str>| {
        fach == Some(fach_id) || thema.is_some_and(|t| themen.contains(t))
    };

    let (eintraege, umfeld) = alle_eintraege(vault, heute)?;
    let events = &reviews(vault)?.events;
    let stand = stand_berechnen(events);
    let mut zeilen: Vec<(usize, u8, KartenZeile)> = eintraege
        .into_iter()
        .filter(|e| gehoert_dazu(e.fach.as_deref(), e.thema.as_deref()))
        .map(|e| {
            let s = stand.get(&e.karte.id);
            let ziel = umfeld.ziel(e.fach.as_deref(), e.schwach, e.wichtigkeit);
            let zeile = KartenZeile {
                faellig_am: s.map(|s| s.faellig_am(ziel)),
                wackelig: wackelig(s),
                art: art_name(e.karte.art).to_string(),
                suchtext: suchtext(&e.karte),
                id: e.karte.id,
                frage: e.karte.frage,
                thema: e.thema,
                thema_titel: e.karte.thema_titel,
                gesperrt: e.gesperrt,
                bearbeitet: e.bearbeitet,
            };
            (e.thema_rang, e.klasse, zeile)
        })
        .collect();

    let schlecht = schlechte(events);
    for o in objekte::list(vault, Typ::Karte)?.0 {
        let doc = &o.doc;
        let thema = text(doc, "thema");
        if !matches!(doc.get_str("art"), Some(ART_FALLEN | ART_VARIANTE))
            || verwaist(doc)
            || !gehoert_dazu(doc.get_str("fach"), thema.as_deref())
        {
            continue;
        }
        let Some(id) = o.id().map(|i| i.to_string()) else {
            continue;
        };
        let lage = umfeld.thema(thema.as_deref());
        let (klasse, art, suchtext, gesperrt, s) = match datei_lesen(doc) {
            Ok(DateiInhalt::Fallen(fallen)) => {
                (KLASSE_FALLEN, ART_FALLEN, fallen.join(" "), false, None)
            }
            Ok(DateiInhalt::Variante(v)) if !schlecht.contains(&id) => {
                let s = stand.get(&id);
                let teile = [Some(v.frage), Some(v.ansatz), v.loesung];
                let suchtext = teile.into_iter().flatten().collect::<Vec<_>>().join(" ");
                (KLASSE_VARIANTE, ART_VARIANTE, suchtext, !lage.frei, s)
            }
            _ => continue,
        };
        let schwach = thema.as_ref().is_some_and(|t| umfeld.schwach.contains(t));
        let ziel = umfeld.ziel(
            doc.get_str("fach"),
            schwach,
            umfeld.wichtigkeiten.rate(thema.as_deref()),
        );
        zeilen.push((
            lage.rang,
            klasse,
            KartenZeile {
                id,
                art: art.to_string(),
                frage: o.titel().to_string(),
                suchtext,
                thema,
                thema_titel: lage.titel,
                gesperrt,
                bearbeitet: super::bearbeitet(doc),
                faellig_am: s.map(|s| s.faellig_am(ziel)),
                wackelig: wackelig(s),
            },
        ));
    }
    zeilen.sort_by(|a, b| {
        (a.0, a.1)
            .cmp(&(b.0, b.1))
            .then_with(|| a.2.frage.cmp(&b.2.frage))
    });
    Ok(zeilen.into_iter().map(|(_, _, z)| z).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::karten::{bearbeiten, wiederholen_heute};
    use crate::Id;
    use chrono::{DateTime, FixedOffset};
    use std::collections::BTreeMap;

    struct Welt {
        _dir: tempfile::TempDir,
        v: Vault,
        fach: Id,
        thema: Id,
    }

    fn heute() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 10, 31).unwrap()
    }

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-10-31T10:00:00+01:00").unwrap()
    }

    fn welt() -> Welt {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Fach", None).unwrap();
        let fach = fach.id().unwrap();
        let thema = objekte::create(&v, Typ::Thema, "Drude", Some(fach)).unwrap();
        let thema = thema.id().unwrap();
        Welt {
            _dir: dir,
            v,
            fach,
            thema,
        }
    }

    impl Welt {
        fn datei(&self, kopf: &str, text: &str) -> String {
            let o = objekte::create(&self.v, Typ::Karte, "Karte", Some(self.fach)).unwrap();
            let id = o.id().unwrap().to_string();
            let inhalt = format!(
                "---\nid: {id}\ntyp: karte\nschema: 1\ntitel: Karte\nfach: {}\nthema: {}\n{kopf}---\n{text}",
                self.fach, self.thema
            );
            std::fs::write(&o.path, inhalt).unwrap();
            id
        }

        fn mc(&self) -> String {
            self.datei(
                "art: mc\nherkunft: lernzentrale:e4/mc/x\n",
                ":::frage\nWie groß?\n\n- [ ] $1$\n- [x] Zwei\n:::\n",
            )
        }
    }

    #[test]
    fn a_card_is_listed_and_comes_at_any_stage() {
        let w = welt();
        let id = w.mc();
        let z = liste(&w.v, &w.fach.to_string(), heute()).unwrap();
        assert_eq!(z.len(), 1);
        assert_eq!((z[0].id.as_str(), z[0].art.as_str()), (id.as_str(), "mc"));
        assert_eq!(z[0].thema_titel.as_deref(), Some("Drude"));
        assert!(!z[0].gesperrt && !z[0].bearbeitet);
        assert!(z[0].suchtext.contains("Zwei"), "{}", z[0].suchtext);

        // No method of its topic has a stage, and the card comes all the same (24. 11.).
        let e = bearbeiten::entwurf(&w.v, &id).unwrap();
        assert!(e.gesperrt.is_none());
        let felder = BTreeMap::from([("loesung".to_string(), "Darum.".to_string())]);
        bearbeiten::speichern(&w.v, &id, &e.stand, &felder, heute()).unwrap();
        assert_eq!(wiederholen_heute(&w.v, jetzt()).unwrap().karten.len(), 1);
        let z = liste(&w.v, &w.fach.to_string(), heute()).unwrap();
        assert!(!z[0].gesperrt && z[0].bearbeitet);
    }

    #[test]
    fn traps_are_listed_after_the_cards_and_dropped_cards_not_at_all() {
        let w = welt();
        w.mc();
        let fallen = w.datei("art: fallen\n", "- Vorzeichen\n");
        w.datei(
            "art: mc\nverwaist: true\n",
            ":::frage\nAlt?\n\n- [x] a\n- [ ] b\n:::\n",
        );
        let z = liste(&w.v, &w.fach.to_string(), heute()).unwrap();
        assert_eq!(z.len(), 2);
        assert_eq!(z[1].id, fallen);
        assert_eq!(z[1].art, "fallen");
        assert!(!z[1].gesperrt);
    }

    #[test]
    fn rows_carry_due_day_shakiness_and_variants() {
        let w = welt();
        let mc = w.mc();
        let variante = w.datei(
            "art: variante\nbezug: 01M63GC0000000000000AFGB01\naenderung: getauscht\n",
            ":::frage\nWo steht der Gegenstand?\n:::\n\n:::ansatz\nLinsengleichung.\n:::\n",
        );
        let s = crate::karten::sitzung_starten(&w.v, jetzt()).unwrap();
        crate::karten::bewerten(&w.v, &s, &mc, 1, jetzt()).unwrap();

        let z = liste(&w.v, &w.fach.to_string(), heute()).unwrap();
        assert_eq!(z.len(), 2);
        assert_eq!(
            (z[0].id.as_str(), z[0].faellig_am),
            (mc.as_str(), Some(heute()))
        );
        assert!(z[0].wackelig);
        assert_eq!(
            (z[1].id.as_str(), z[1].art.as_str()),
            (variante.as_str(), "variante")
        );
        assert!(z[1].suchtext.contains("Linsengleichung"));
        assert!(!z[1].wackelig && z[1].faellig_am.is_none() && !z[1].gesperrt);

        // A variant marked bad is gone, as from the chain.
        crate::karten::karte_schlecht(&w.v, &variante, None, None, jetzt()).unwrap();
        assert_eq!(liste(&w.v, &w.fach.to_string(), heute()).unwrap().len(), 1);
    }

    fn zeile(id: &str, art: &str, faellig: Option<u32>, wackelig: bool) -> KartenZeile {
        KartenZeile {
            id: id.into(),
            art: art.into(),
            frage: id.into(),
            suchtext: String::new(),
            thema: None,
            thema_titel: None,
            gesperrt: false,
            bearbeitet: false,
            faellig_am: faellig.map(|d| NaiveDate::from_ymd_opt(2026, 11, d).unwrap()),
            wackelig,
        }
    }

    fn ids(z: &[KartenZeile]) -> Vec<&str> {
        z.iter().map(|z| z.id.as_str()).collect()
    }

    #[test]
    fn sort_and_filter_for_the_buttons() {
        let mut gesperrt = zeile("05", "formel", Some(1), false);
        gesperrt.gesperrt = true;
        let zeilen = vec![
            zeile("01", "fallen", None, false),
            zeile("04", "formel", None, false),
            zeile("02", "formel", Some(9), true),
            gesperrt,
            zeile("03", "mc", Some(3), false),
            // A pair is as new as its newer node.
            zeile("v-00-09", "verwechslung", Some(3), false),
        ];
        let nach = |s, art| ids(&ordnen(zeilen.clone(), s, art)).join(",");
        assert_eq!(nach(Sortierung::Thema, None), "01,04,02,05,03,v-00-09");
        assert_eq!(nach(Sortierung::Faellig, None), "03,v-00-09,02,04,01,05");
        assert_eq!(nach(Sortierung::Wackelig, None), "02,03,v-00-09,04,01,05");
        assert_eq!(nach(Sortierung::Neueste, None), "v-00-09,05,04,03,02,01");
        assert_eq!(nach(Sortierung::Faellig, Some("formel")), "02,04,05");
        assert!(ordnen(zeilen.clone(), Sortierung::Thema, Some("variante")).is_empty());
        let mut mit = zeilen;
        mit.push(zeile("06", "variante", None, false));
        assert_eq!(
            ids(&ordnen(mit, Sortierung::Thema, Some(ZEIGEN_ANSATZ))),
            ["06"]
        );
    }

    #[test]
    fn only_the_cards_of_this_subject() {
        let w = welt();
        w.mc();
        let anderes = objekte::create(&w.v, Typ::Fach, "Anderes", None).unwrap();
        let id = anderes.id().unwrap().to_string();
        assert!(liste(&w.v, &id, heute()).unwrap().is_empty());
        assert!(liste(&w.v, "01M63GBT56G637ZN7Z7N0XAC5X", heute()).is_err());
    }
}
