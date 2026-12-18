//! "Zum Verbessern" on the cards page (0.8.20, `docs/format/fach.md`, "Karte verbessern"): the
//! marked cards of a subject with his sentence and their fields as they are ("vorher"), and
//! taking a new version the tutor proposed. `bearbeiten::pruefen` checks a proposal first.
//!
//! Proposals are not stored: the tutor makes them, the app shows "vorher" and "nachher", and
//! only what he takes is written, the same way as a change from the editor
//! (`karten::bearbeiten`). Leaving one is `fachformat::karte_verbessert(vault, karte, false)`.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use serde::Serialize;

use super::bearbeiten::{self, KarteGespeichert, KartenEntwurf};
use super::liste::{liste, KartenZeile};
use crate::error::{Error, Result};
use crate::{fachformat, log, Vault};

/// A card waiting to be improved.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ZumVerbessern.ts"))]
pub struct ZumVerbessern {
    pub karte: KartenZeile,
    /// His sentence: what is bad about it.
    pub grund: String,
    /// The fields as they are now and the `stand` to name when taking a new version. With
    /// `gesperrt` no new version can be taken (a variant, a pair, an imported node); leave it then.
    pub vorher: KartenEntwurf,
}

fn markiert(vault: &Vault) -> Result<Vec<fachformat::Verbessern>> {
    Ok(fachformat::zum_verbessern(
        &log::read_shared(&vault.path("reviews"))?.events,
    ))
}

/// The marked cards of a subject, oldest mark first. Fails for a subject that does not exist.
pub fn zum_verbessern(
    vault: &Vault,
    fach_id: &str,
    heute: NaiveDate,
) -> Result<Vec<ZumVerbessern>> {
    let zeilen = liste(vault, fach_id, heute)?;
    let mut aus = Vec::new();
    for v in markiert(vault)? {
        let Some(karte) = zeilen.iter().find(|z| z.id == v.karte) else {
            continue;
        };
        let vorher = bearbeiten::entwurf(vault, &karte.id).unwrap_or_else(|e| KartenEntwurf {
            id: karte.id.clone(),
            felder: Vec::new(),
            gesperrt: Some(e.to_string()),
            stand: String::new(),
            bild_verdeckung: None,
        });
        aus.push(ZumVerbessern {
            karte: karte.clone(),
            grund: v.grund,
            vorher,
        });
    }
    Ok(aus)
}

/// Takes the new version: writes it like the editor does (same ID and file, the FSRS state stays)
/// and only then ends the mark with `uebernommen: true`. A card not marked is refused before
/// anything is written.
pub fn uebernehmen(
    vault: &Vault,
    karte: &str,
    stand: &str,
    felder: &BTreeMap<String, String>,
    heute: NaiveDate,
) -> Result<KarteGespeichert> {
    if !markiert(vault)?.iter().any(|v| v.karte == karte) {
        return Err(Error::Rejected(
            "Diese Karte steht nicht unter „zum Verbessern“.".into(),
        ));
    }
    let gespeichert = bearbeiten::speichern(vault, karte, stand, felder, heute)?;
    fachformat::karte_verbessert(vault, karte, true)?;
    Ok(gespeichert)
}

/// A new version the tutor proposed for a marked card ("Alle verbessern", S5). Not stored.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Vorschlag {
    pub karte: String,
    /// Only fields the card has; those left out stay as they are.
    pub felder: BTreeMap<String, String>,
    /// Why it cannot be taken as it is (the editor's check); `None` if it can.
    pub fehler: Option<String>,
}

/// The task for the tutor: every card of `liste` that can be changed, with his sentence and its
/// fields. `None` if there is none. The tutor only formulates; [`vorschlaege_lesen`] checks.
pub fn auftrag(liste: &[ZumVerbessern]) -> Option<String> {
    let mut text = String::from(
        "Diese Karten hat er beim Lernen als schlecht markiert; bei jeder steht, was ihn stört. \
         Schlag je Karte eine bessere Fassung vor: nur ändern, was nötig ist, Formeln in LaTeX wie \
         bisher. Im JSON steht jeder Backslash doppelt (`\\\\frac`). Antworte nur mit einem JSON-Array, ohne Text davor oder danach, und lass Felder \
         weg, die gleich bleiben:\n\
         [{\"karte\": \"<ID>\", \"felder\": {\"<Feldname>\": \"<neuer Text>\"}}]\n",
    );
    let mut eine = false;
    for v in liste.iter().filter(|v| v.vorher.gesperrt.is_none()) {
        eine = true;
        text.push_str(&format!(
            "\n## Karte {}\nWas ihn stört: {}\n",
            v.karte.id, v.grund
        ));
        for f in &v.vorher.felder {
            text.push_str(&format!("### {} ({})\n{}\n", f.name, f.titel, f.wert));
        }
    }
    eine.then_some(text)
}

#[derive(serde::Deserialize)]
struct Antwort {
    karte: String,
    #[serde(default)]
    felder: BTreeMap<String, String>,
}

/// Reads the tutor's answer to [`auftrag`]: the JSON array in it, kept to the changeable cards of
/// `liste` and their fields, each checked with `bearbeiten::pruefen`. Writes nothing.
pub fn vorschlaege_lesen(
    vault: &Vault,
    liste: &[ZumVerbessern],
    antwort: &str,
) -> Result<Vec<Vorschlag>> {
    let unlesbar = || Error::Rejected("Der Tutor hat keine lesbaren Vorschläge geschickt.".into());
    let (Some(von), Some(bis)) = (antwort.find('['), antwort.rfind(']')) else {
        return Err(unlesbar());
    };
    let roh: Vec<Antwort> = serde_json::from_str(antwort.get(von..=bis).ok_or_else(unlesbar)?)
        .map_err(|_| unlesbar())?;
    let mut aus: Vec<Vorschlag> = Vec::new();
    for r in roh {
        let Some(v) = liste
            .iter()
            .find(|v| v.karte.id == r.karte && v.vorher.gesperrt.is_none())
        else {
            continue;
        };
        if aus.iter().any(|a| a.karte == r.karte) {
            continue;
        }
        let felder: BTreeMap<String, String> = r
            .felder
            .into_iter()
            .filter(|(k, _)| v.vorher.felder.iter().any(|f| &f.name == k))
            .collect();
        // A single backslash in JSON turns LaTeX like `\frac` into a control character.
        let kaputt = felder
            .values()
            .any(|t| t.chars().any(|c| c.is_control() && c != '\n'));
        let fehler = if kaputt {
            Some("Steuerzeichen im Vorschlag, wohl ein LaTeX-Backslash. Bitte neu verbessern lassen.".into())
        } else {
            bearbeiten::pruefen(vault, &r.karte, &v.vorher.stand, &felder)
                .err()
                .map(|e| e.to_string())
        };
        aus.push(Vorschlag {
            karte: r.karte,
            felder,
            fehler,
        });
    }
    Ok(aus)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::objekte::{self, Typ};
    use crate::Id;

    struct Welt {
        _dir: tempfile::TempDir,
        v: Vault,
        fach: String,
    }

    fn heute() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 2).unwrap()
    }

    fn welt() -> Welt {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "QM", None).unwrap();
        let fach = fach.id().unwrap().to_string();
        Welt { _dir: dir, v, fach }
    }

    impl Welt {
        fn karte(&self, fach: &str, kopf: &str, text: &str) -> String {
            let o = objekte::create(
                &self.v,
                Typ::Karte,
                "Karte",
                Some(fach.parse::<Id>().unwrap()),
            )
            .unwrap();
            let id = o.id().unwrap().to_string();
            let inhalt = format!(
                "---\nid: {id}\ntyp: karte\nschema: 1\ntitel: Karte\nfach: {fach}\n{kopf}---\n{text}"
            );
            std::fs::write(&o.path, inhalt).unwrap();
            id
        }

        fn formel(&self) -> String {
            self.karte(
                &self.fach,
                "art: formel\n",
                ":::frage\nBorn-Regel\n:::\n\n:::loesung\n$$P = |a|^2$$\n:::\n",
            )
        }
    }

    fn felder(frage: &str) -> BTreeMap<String, String> {
        BTreeMap::from([("frage".to_string(), frage.to_string())])
    }

    #[test]
    fn marked_cards_of_the_subject_with_sentence_and_fields() {
        let w = welt();
        let a = w.formel();
        let b = w.formel();
        let variante = w.karte(
            &w.fach,
            "art: variante\nbezug: 01M63GC0000000000000AFGB01\naenderung: getauscht\n",
            ":::frage\nWo?\n:::\n\n:::ansatz\nLinse.\n:::\n",
        );
        let anderes = objekte::create(&w.v, Typ::Fach, "Optik", None).unwrap();
        let fremd = w.karte(
            &anderes.id().unwrap().to_string(),
            "art: formel\n",
            ":::frage\nX\n:::\n\n:::loesung\n$$x$$\n:::\n",
        );
        for k in [&b, &fremd, &a, &variante] {
            fachformat::karte_markieren(&w.v, k, "zu lang", None).unwrap();
        }
        fachformat::karte_markieren(&w.v, &b, "zwei Sachen auf einer Karte", None).unwrap();

        let z = zum_verbessern(&w.v, &w.fach, heute()).unwrap();
        let ids: Vec<&str> = z.iter().map(|v| v.karte.id.as_str()).collect();
        assert_eq!(ids, [b.as_str(), a.as_str(), variante.as_str()]);
        assert_eq!(z[0].grund, "zwei Sachen auf einer Karte");
        assert_eq!(z[0].vorher.felder[0].wert, "Born-Regel");
        assert!(z[0].vorher.gesperrt.is_none() && !z[0].vorher.stand.is_empty());
        assert!(z[2].vorher.gesperrt.is_some(), "no editor for variants");

        // Leaving one ends its mark.
        fachformat::karte_verbessert(&w.v, &a, false).unwrap();
        assert_eq!(zum_verbessern(&w.v, &w.fach, heute()).unwrap().len(), 2);
    }

    #[test]
    fn taking_a_new_version_writes_it_and_ends_the_mark() {
        let w = welt();
        let k = w.formel();
        let vorher = bearbeiten::entwurf(&w.v, &k).unwrap();

        // Not marked: refused, nothing written.
        let neu = felder("Wahrscheinlichkeit einer Messung (Born-Regel)");
        assert!(uebernehmen(&w.v, &k, &vorher.stand, &neu, heute()).is_err());
        assert_eq!(bearbeiten::entwurf(&w.v, &k).unwrap().stand, vorher.stand);

        fachformat::karte_markieren(&w.v, &k, "zu knapp", None).unwrap();
        // A broken proposal fails the check and the taking; the mark stays.
        let kaputt = felder("");
        assert!(bearbeiten::pruefen(&w.v, &k, &vorher.stand, &kaputt).is_err());
        assert!(uebernehmen(&w.v, &k, &vorher.stand, &kaputt, heute()).is_err());
        assert_eq!(zum_verbessern(&w.v, &w.fach, heute()).unwrap().len(), 1);

        bearbeiten::pruefen(&w.v, &k, &vorher.stand, &neu).unwrap();
        assert_eq!(bearbeiten::entwurf(&w.v, &k).unwrap().stand, vorher.stand);
        let g = uebernehmen(&w.v, &k, &vorher.stand, &neu, heute()).unwrap();
        assert_ne!(g.stand, vorher.stand);
        let nachher = bearbeiten::entwurf(&w.v, &k).unwrap();
        assert_eq!(nachher.felder[0].wert, neu["frage"]);
        assert!(zum_verbessern(&w.v, &w.fach, heute()).unwrap().is_empty());
        let events = log::read_all(&w.v.path("reviews")).unwrap().events;
        let letzte = events.last().unwrap();
        assert_eq!(letzte["art"], fachformat::ART_KARTE_VERBESSERT);
        assert_eq!(
            (letzte["karte"].as_str(), letzte["uebernommen"].as_bool()),
            (Some(k.as_str()), Some(true))
        );
    }

    /// Testpunkt 25 (S5): "Alle verbessern" gives the tutor the cards it may change and reads
    /// its answer back, each proposal checked like the editor checks.
    #[test]
    fn the_tutor_gets_the_marked_cards_and_its_answer_is_checked() {
        let w = welt();
        let a = w.formel();
        let b = w.formel();
        let variante = w.karte(
            &w.fach,
            "art: variante\nbezug: 01M63GC0000000000000AFGB01\naenderung: getauscht\n",
            ":::frage\nWo?\n:::\n\n:::ansatz\nLinse.\n:::\n",
        );
        assert!(auftrag(&[]).is_none());
        for k in [&a, &b, &variante] {
            fachformat::karte_markieren(&w.v, k, "Frage ist zu knapp", None).unwrap();
        }
        let liste = zum_verbessern(&w.v, &w.fach, heute()).unwrap();
        let text = auftrag(&liste).unwrap();
        assert!(text.contains(&a) && text.contains(&b) && text.contains("Born-Regel"));
        assert!(text.contains("Frage ist zu knapp"));
        assert!(!text.contains(&variante), "a locked card cannot be changed");

        let antwort = format!(
            "Hier:\n```json\n[{{\"karte\":\"{a}\",\"felder\":{{\"frage\":\"Born-Regel: Wahrscheinlichkeit\",\"x\":\"y\"}}}},\
             {{\"karte\":\"{b}\",\"felder\":{{\"frage\":\"\"}}}},\
             {{\"karte\":\"{variante}\",\"felder\":{{\"frage\":\"Wo genau?\"}}}},\
             {{\"karte\":\"fremd\",\"felder\":{{\"frage\":\"?\"}}}}]\n```"
        );
        let v = vorschlaege_lesen(&w.v, &liste, &antwort).unwrap();
        assert_eq!(v.len(), 2, "{v:?}");
        assert_eq!(v[0].karte, a);
        assert_eq!(
            v[0].felder,
            felder("Born-Regel: Wahrscheinlichkeit"),
            "unknown fields are dropped"
        );
        assert!(v[0].fehler.is_none());
        assert_eq!(v[1].karte, b);
        assert!(v[1].fehler.is_some(), "an empty question fails the check");
        // Reading writes nothing.
        assert_eq!(zum_verbessern(&w.v, &w.fach, heute()).unwrap().len(), 3);

        assert!(vorschlaege_lesen(&w.v, &liste, "Ich weiß nicht.").is_err());

        // LaTeX with a single backslash turns "\frac" into a form feed: refused, not stored.
        assert!(
            text.contains("\\\\frac"),
            "the task asks for doubled backslashes"
        );
        let antwort = format!(
            "[{{\"karte\":\"{a}\",\"felder\":{{\"frage\":\"$\\frac{{1}}{{2}}$\"}}}},\
             {{\"karte\":\"{b}\",\"felder\":{{\"frage\":\"$\\\\frac{{1}}{{2}}$\\nZeile\"}}}}]"
        );
        let v = vorschlaege_lesen(&w.v, &liste, &antwort).unwrap();
        assert!(
            v[0].fehler.as_deref().unwrap().contains("Steuerzeichen"),
            "{v:?}"
        );
        assert!(v[1].fehler.is_none(), "{v:?}");
        assert_eq!(v[1].felder["frage"], "$\\frac{1}{2}$\nZeile");
    }
}
