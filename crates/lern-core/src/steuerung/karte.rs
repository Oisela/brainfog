//! The card the tutor shows when it says "lerne jetzt das". The tutor only names a target; here the
//! code looks it up and builds the card, with the title from the file, the reason from the
//! calculation and the level from the learner's progress. A target that does not exist, or that
//! nothing may lead to, is no card.

use chrono::{DateTime, FixedOffset};
use serde::Serialize;

use super::SteuerZiel;
use crate::altpruefung::Art;
use crate::lektion::Stufe;
use crate::lernen;
use crate::objekte;
use crate::{uebersicht, Id, Result, Vault};

/// One click leads there, at the level of the progress log and never below it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KlickKarte.ts"))]
pub struct KlickKarte {
    pub ziel: SteuerZiel,
    /// From the calculation, if it names this target.
    pub warum: Option<String>,
    /// The level a lesson opens at. `None`: no single lesson, the target asks itself.
    pub stufe: Option<Stufe>,
}

fn abgelehnt(e: crate::ablauf::AblaufFehler) -> crate::Error {
    crate::Error::Rejected(e.to_string())
}

fn thema_von(doc: &crate::frontmatter::Document) -> Option<Id> {
    doc.get_str("thema")?.parse().ok()
}

fn lektion_ziel(
    vault: &Vault,
    id: Id,
    schritt: Option<&str>,
) -> Result<Option<(SteuerZiel, Option<Stufe>)>> {
    let Some(o) = objekte::find(vault, id)?.filter(|o| o.doc.get_str("typ") == Some("lektion"))
    else {
        return Ok(None);
    };
    if super::zurueckgehaltene_lektionen(vault)?.contains(&id) {
        return Ok(None);
    }
    let schritt = match schritt.filter(|s| !s.trim().is_empty()) {
        // A step the lesson does not have is a wrong ID, so there is no card.
        Some(s) => {
            let text = std::fs::read_to_string(&o.path).map_err(crate::error::io(&o.path))?;
            let da = crate::lektion::lade(&text).is_ok_and(|l| l.schritt(s).is_some());
            if !da {
                return Ok(None);
            }
            Some(s.to_string())
        }
        None => None,
    };
    let ziel = SteuerZiel::Lektion {
        lektion: id,
        titel: o.titel().to_string(),
        thema: thema_von(&o.doc),
        schritt,
        aufgabe: o.doc.get_str("rolle").is_some_and(|r| !r.trim().is_empty()),
    };
    Ok(Some((
        ziel,
        Some(lernen::stufe_aus_fortschritt(vault, id).map_err(abgelehnt)?),
    )))
}

fn thema_ziel(vault: &Vault, id: Id) -> Result<Option<(SteuerZiel, Option<Stufe>)>> {
    let Some(o) = objekte::find(vault, id)?.filter(|o| o.doc.get_str("typ") == Some("thema"))
    else {
        return Ok(None);
    };
    let text = id.to_string();
    let pfade: Vec<_> = lernen::lektionen(vault)
        .map_err(abgelehnt)?
        .into_iter()
        .filter(|l| l.thema.as_deref() == Some(&text) && l.rolle.is_none())
        .collect();
    let stufe = match pfade.as_slice() {
        [l] => Some(l.stufe),
        _ => None,
    };
    let ziel = SteuerZiel::Thema {
        thema: id,
        titel: o.titel().to_string(),
    };
    Ok(Some((ziel, stufe)))
}

fn blatt_ziel(vault: &Vault, id: Id, nr: Option<&str>) -> Result<Option<SteuerZiel>> {
    let Some(g) = uebersicht::finde_pruefung(vault, id)?
        .filter(|g| g.pruefung.art == Art::Uebung && !g.pruefung.unberuehrt)
    else {
        return Ok(None);
    };
    let nr = nr.map(str::trim).filter(|n| !n.is_empty());
    if nr.is_some_and(|n| !g.pruefung.teilaufgaben.iter().any(|t| t.nr == n)) {
        return Ok(None);
    }
    Ok(Some(SteuerZiel::Blatt {
        blatt: id,
        titel: g.pruefung.titel,
        fach: g.fach,
        nr: nr.map(str::to_string),
    }))
}

fn probe_ziel(vault: &Vault, id: Id) -> Result<Option<SteuerZiel>> {
    if super::zurueckgehaltene_pruefungen(vault)?.contains(&id) {
        return Ok(None);
    }
    let g = uebersicht::finde_pruefung(vault, id)?
        .filter(|g| g.pruefung.art != Art::Uebung && g.pruefung.art != Art::Altfragen);
    Ok(g.map(|g| SteuerZiel::Probe {
        pruefung: id,
        titel: g.pruefung.titel,
        fach: g.fach,
    }))
}

/// Two targets lead to the same place.
fn gleich(a: &SteuerZiel, b: &SteuerZiel) -> bool {
    match (a, b) {
        (SteuerZiel::Lektion { lektion: x, .. }, SteuerZiel::Lektion { lektion: y, .. }) => x == y,
        (SteuerZiel::Thema { thema: x, .. }, SteuerZiel::Thema { thema: y, .. }) => x == y,
        (SteuerZiel::Blatt { blatt: x, .. }, SteuerZiel::Blatt { blatt: y, .. }) => x == y,
        (SteuerZiel::Probe { pruefung: x, .. }, SteuerZiel::Probe { pruefung: y, .. }) => x == y,
        (SteuerZiel::Karten, SteuerZiel::Karten) => true,
        _ => false,
    }
}

/// The card for this target, or `None` when there is nothing to show. `art` is `thema`, `lektion`,
/// `karten`, `blatt` or `probe`.
pub fn karte(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    art: &str,
    id: Option<&str>,
    schritt: Option<&str>,
    nr: Option<&str>,
) -> Result<Option<KlickKarte>> {
    let id: Option<Id> = id.and_then(|i| i.trim().parse().ok());
    let gefunden = match (art, id) {
        ("karten", _) => Some((SteuerZiel::Karten, None)),
        ("thema", Some(id)) => thema_ziel(vault, id)?,
        ("lektion", Some(id)) => lektion_ziel(vault, id, schritt)?,
        ("blatt", Some(id)) => blatt_ziel(vault, id, nr)?.map(|z| (z, None)),
        ("probe", Some(id)) => probe_ziel(vault, id)?.map(|z| (z, None)),
        _ => None,
    };
    let Some((ziel, stufe)) = gefunden else {
        return Ok(None);
    };
    let warum = super::lage(vault, jetzt, None)?
        .naechstes
        .into_iter()
        .find(|e| gleich(&e.ziel, &ziel))
        .map(|e| e.warum);
    Ok(Some(KlickKarte { ziel, warum, stufe }))
}

#[cfg(test)]
mod tests {
    use chrono::{DateTime, Duration};

    use super::*;
    use crate::log;

    const THEMA: &str = "01M61H2CKRFX9D24ABQ3HJ2CND";
    const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-01T12:00:00+01:00").unwrap()
    }

    fn kopiere(von: &std::path::Path, nach: &std::path::Path) {
        std::fs::create_dir_all(nach).unwrap();
        for e in std::fs::read_dir(von).unwrap() {
            let e = e.unwrap();
            let ziel = nach.join(e.file_name());
            if e.file_type().unwrap().is_dir() {
                kopiere(&e.path(), &ziel);
            } else {
                std::fs::copy(e.path(), ziel).unwrap();
            }
        }
    }

    fn beispiel() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let quelle =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        kopiere(&quelle, dir.path());
        let v = Vault::open(dir.path()).unwrap();
        v.set_device("test").unwrap();
        (dir, v)
    }

    fn stufe_setzen(v: &Vault, stufe: &str) {
        let mut e = log::Event::new();
        e.insert("art".into(), "stufe".into());
        e.insert("objekt".into(), LEKTION.into());
        e.insert("stufe".into(), stufe.into());
        let t = jetzt() - Duration::days(1);
        e.insert("t".into(), t.to_rfc3339().into());
        log::append(&v.path("fortschritt"), "test", e).unwrap();
    }

    #[test]
    fn a_card_takes_its_level_from_the_log_and_not_from_the_tutor() {
        let (_d, v) = beispiel();
        let k = karte(&v, jetzt(), "lektion", Some(LEKTION), None, None)
            .unwrap()
            .unwrap();
        assert_eq!(k.stufe, Some(Stufe::C));
        stufe_setzen(&v, "H");
        let k = karte(&v, jetzt(), "lektion", Some(LEKTION), None, None)
            .unwrap()
            .unwrap();
        assert_eq!(k.stufe, Some(Stufe::H), "a click must not fall back to C");
        match k.ziel {
            SteuerZiel::Lektion { titel, .. } => assert!(!titel.is_empty()),
            z => panic!("{z:?}"),
        }
    }

    #[test]
    fn a_topic_with_one_path_has_its_level() {
        let (_d, v) = beispiel();
        stufe_setzen(&v, "H");
        let k = karte(&v, jetzt(), "thema", Some(THEMA), None, None)
            .unwrap()
            .unwrap();
        assert_eq!(k.stufe, Some(Stufe::H));
    }

    #[test]
    fn invalid_targets_are_no_cards() {
        let (_d, v) = beispiel();
        let fremd = Id::new().to_string();
        for (art, id) in [
            ("lektion", Some(fremd.as_str())),
            ("lektion", Some("kaputt")),
            ("lektion", None),
            ("thema", Some(fremd.as_str())),
            // Right ID, wrong kind.
            ("thema", Some(LEKTION)),
            ("lektion", Some(THEMA)),
            ("blatt", Some(LEKTION)),
            ("probe", Some(fremd.as_str())),
            ("etwas", Some(LEKTION)),
        ] {
            assert_eq!(
                karte(&v, jetzt(), art, id, None, None).unwrap(),
                None,
                "{art}"
            );
        }
        let ohne_schritt = karte(
            &v,
            jetzt(),
            "lektion",
            Some(LEKTION),
            Some("s-gibt-es-nicht"),
            None,
        );
        assert_eq!(ohne_schritt.unwrap(), None);
    }

    #[test]
    fn a_step_that_exists_stays_on_the_card() {
        let (_d, v) = beispiel();
        let k = karte(
            &v,
            jetzt(),
            "lektion",
            Some(LEKTION),
            Some("s-ansatz"),
            None,
        )
        .unwrap()
        .unwrap();
        assert!(matches!(
            k.ziel,
            SteuerZiel::Lektion {
                schritt: Some(_),
                ..
            }
        ));
    }

    #[test]
    fn the_round_of_cards_needs_no_id() {
        let (_d, v) = beispiel();
        let k = karte(&v, jetzt(), "karten", None, None, None)
            .unwrap()
            .unwrap();
        assert_eq!(k.ziel, SteuerZiel::Karten);
        assert_eq!(k.stufe, None);
    }

    #[test]
    fn probe_card_blocks_held_back_exam_and_allows_open_exam() {
        let (_d, v) = beispiel();
        let fach = crate::objekte::list(&v, crate::objekte::Typ::Fach)
            .unwrap()
            .0
            .into_iter()
            .next()
            .unwrap();
        let fach_id = fach.id().unwrap();
        let p_dir = fach.path.parent().unwrap().join("pruefungen");
        std::fs::create_dir_all(&p_dir).unwrap();

        let geheim = Id::new();
        let offen = Id::new();
        std::fs::write(
            p_dir.join(format!("{geheim}-geheim.md")),
            format!(
                "---\nid: {geheim}\ntyp: pruefung\nschema: 1\ntitel: Geheim\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nteilaufgaben: []\n---\n"
            ),
        )
        .unwrap();
        std::fs::write(
            p_dir.join(format!("{offen}-offen.md")),
            format!(
                "---\nid: {offen}\ntyp: pruefung\nschema: 1\ntitel: Offen\nfach: {fach_id}\nart: pruefung\nunberuehrt: false\nteilaufgaben: []\n---\n"
            ),
        )
        .unwrap();

        assert_eq!(
            karte(&v, jetzt(), "probe", Some(&geheim.to_string()), None, None).unwrap(),
            None
        );
        let k = karte(&v, jetzt(), "probe", Some(&offen.to_string()), None, None)
            .unwrap()
            .unwrap();
        assert!(matches!(
            k.ziel,
            SteuerZiel::Probe { pruefung, .. } if pruefung == offen
        ));
    }

    #[test]
    fn no_spoiler_blocks_withheld_lesson_untouched_sheet_and_wrong_probe_kinds() {
        let (_d, v) = beispiel();
        let fach = crate::objekte::list(&v, crate::objekte::Typ::Fach)
            .unwrap()
            .0
            .into_iter()
            .next()
            .unwrap();
        let fach_id = fach.id().unwrap();
        let p_dir = fach.path.parent().unwrap().join("pruefungen");
        std::fs::create_dir_all(&p_dir).unwrap();

        // Withheld exam referencing LEKTION must block `karte("lektion", LEKTION)` (No-Spoiler).
        let klausur = Id::new();
        std::fs::write(
            p_dir.join(format!("{klausur}-klausur.md")),
            format!(
                "---\nid: {klausur}\ntyp: pruefung\nschema: 1\ntitel: Geheime Klausur\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen:\n  - {LEKTION}\n---\n"
            ),
        )
        .unwrap();
        assert_eq!(
            karte(&v, jetzt(), "lektion", Some(LEKTION), None, None).unwrap(),
            None
        );

        // Untouched exercise sheet is blocked; open exercise sheet works only for existing task nr.
        let blatt_geheim = Id::new();
        let blatt_offen = Id::new();
        let altfragen = Id::new();
        std::fs::write(
            p_dir.join(format!("{blatt_geheim}-b1.md")),
            format!(
                "---\nid: {blatt_geheim}\ntyp: pruefung\nschema: 1\ntitel: Blatt Geheim\nfach: {fach_id}\nart: uebung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n---\n"
            ),
        )
        .unwrap();
        std::fs::write(
            p_dir.join(format!("{blatt_offen}-b2.md")),
            format!(
                "---\nid: {blatt_offen}\ntyp: pruefung\nschema: 1\ntitel: Blatt Offen\nfach: {fach_id}\nart: uebung\nunberuehrt: false\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n---\n"
            ),
        )
        .unwrap();
        std::fs::write(
            p_dir.join(format!("{altfragen}-af.md")),
            format!(
                "---\nid: {altfragen}\ntyp: pruefung\nschema: 1\ntitel: Altfragen\nfach: {fach_id}\nart: altfragen\nunberuehrt: false\nteilaufgaben: []\n---\n"
            ),
        )
        .unwrap();

        assert_eq!(
            karte(
                &v,
                jetzt(),
                "blatt",
                Some(&blatt_geheim.to_string()),
                None,
                None
            )
            .unwrap(),
            None
        );
        assert_eq!(
            karte(
                &v,
                jetzt(),
                "blatt",
                Some(&blatt_offen.to_string()),
                None,
                Some("99")
            )
            .unwrap(),
            None
        );
        let ok_blatt = karte(
            &v,
            jetzt(),
            "blatt",
            Some(&blatt_offen.to_string()),
            None,
            Some("1"),
        )
        .unwrap()
        .unwrap();
        assert!(matches!(
            ok_blatt.ziel,
            SteuerZiel::Blatt { blatt, nr: Some(ref n), .. } if blatt == blatt_offen && n == "1"
        ));

        // Neither exercises nor altfragen collections qualify as mock exams (`probe`).
        assert_eq!(
            karte(
                &v,
                jetzt(),
                "probe",
                Some(&blatt_offen.to_string()),
                None,
                None
            )
            .unwrap(),
            None
        );
        assert_eq!(
            karte(
                &v,
                jetzt(),
                "probe",
                Some(&altfragen.to_string()),
                None,
                None
            )
            .unwrap(),
            None
        );
    }
}
