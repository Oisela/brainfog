//! "Anschauen" of one subject (ANSCHAUEN-LISTE): its tafeln and applets in one list per topic, so
//! the learner finds again what the tutor built and showed. For him a tafel and an applet are the
//! same thing, something to look at.
//!
//! Derived, never stored. A tafel belongs to the topic in its `thema`. One without a topic (or
//! with one that no longer exists) belongs to no subject, so it stands under "Ohne Thema" in every
//! subject rather than nowhere. Applets keep their rules from [`applets::applets_liste`]: one
//! under each of its topics, one without a topic under "Ohne Thema".

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::objekte::{self, Typ};
use crate::vault::Vault;
use crate::{applets, tafeln, uebersicht, Result};

/// What an entry is: the app opens a tafel with `zeige_tafel`, an applet with `zeige_applet`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AnschauenArt.ts"))]
#[serde(rename_all = "lowercase")]
pub enum Art {
    Tafel,
    Applet,
}

/// One thing to look at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AnschauenEintrag.ts"))]
pub struct Eintrag {
    pub art: Art,
    /// ID of the tafel or key of the applet.
    pub ziel: String,
    pub titel: String,
    /// Day the tafel was made (`JJJJ-MM-TT`); applets carry none.
    pub datum: Option<String>,
    /// Why the tafel or applet cannot be opened (German); `None` if it loads.
    pub kaputt: Option<String>,
}

/// The entries of one topic, or of none (`thema: None`, "Ohne Thema").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AnschauenThema.ts"))]
pub struct Thema {
    pub thema: Option<String>,
    pub eintraege: Vec<Eintrag>,
}

/// The tafeln and applets of the subject `fach_id`, grouped by topic in topic order, "Ohne Thema"
/// last; only groups with entries. In a group the tafeln come first, newest first, then the
/// applets by title (they have no date). `None` if there is no subject with this ID.
pub fn liste(vault: &Vault, fach_id: &str) -> Result<Option<Vec<Thema>>> {
    let Some(themen) = uebersicht::themen_des_fachs(vault, fach_id)? else {
        return Ok(None);
    };
    // Unreadable topics are left out; `lern pruefe` reports them.
    let alle_themen: BTreeSet<String> = objekte::list(vault, Typ::Thema)?
        .0
        .iter()
        .filter_map(|o| o.doc.get_str("id").map(|s| s.trim().to_string()))
        .collect();

    let mut je: BTreeMap<Option<String>, Vec<Eintrag>> = BTreeMap::new();
    // By `erstellt`, not by ID: a tafel can be written later than it says (a sync, an import).
    // Times with different offsets do not sort as text, so they are parsed; unreadable ones last.
    // A broken tafel is listed as such, not left out: the learner looks for it here.
    let mut alle = tafeln::liste_mit_kaputten(vault)?;
    alle.sort_by_cached_key(|(t, _)| {
        std::cmp::Reverse((
            chrono::DateTime::parse_from_rfc3339(t.erstellt.trim()).ok(),
            t.id.clone(),
        ))
    });
    for (t, kaputt) in alle {
        let thema = t.thema.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let gruppe = match thema {
            Some(id) if themen.iter().any(|x| x.id == id) => Some(id.to_string()),
            Some(id) if alle_themen.contains(id) => continue,
            _ => None,
        };
        je.entry(gruppe).or_default().push(Eintrag {
            art: Art::Tafel,
            datum: t.erstellt.get(..10).map(str::to_string),
            ziel: t.id,
            titel: t.titel,
            kaputt,
        });
    }

    let mut zeilen = applets::applets_liste(vault, fach_id)?.unwrap_or_default();
    zeilen.sort_by(|a, b| {
        a.titel
            .to_lowercase()
            .cmp(&b.titel.to_lowercase())
            .then_with(|| a.key.cmp(&b.key))
    });
    for a in zeilen {
        let gruppen: Vec<Option<String>> = if a.themen.is_empty() {
            vec![None]
        } else {
            a.themen.iter().map(|t| Some(t.id.clone())).collect()
        };
        for g in gruppen {
            je.entry(g).or_default().push(Eintrag {
                art: Art::Applet,
                ziel: a.key.clone(),
                titel: a.titel.clone(),
                datum: None,
                kaputt: a.kaputt.clone(),
            });
        }
    }

    let mut aus: Vec<Thema> = themen
        .iter()
        .filter_map(|t| {
            je.remove(&Some(t.id.clone())).map(|eintraege| Thema {
                thema: Some(t.id.clone()),
                eintraege,
            })
        })
        .collect();
    if let Some(eintraege) = je.remove(&None) {
        aus.push(Thema {
            thema: None,
            eintraege,
        });
    }
    Ok(Some(aus))
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use chrono::DateTime;

    use super::*;

    const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";
    const FEDERPENDEL: &str = "01M61H2CKRFX9D24ABQ3HJ2CND";

    fn kopiere(von: &Path, nach: &Path) {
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

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let beispiel = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        kopiere(&beispiel, dir.path());
        let vault = Vault::open(dir.path()).unwrap();
        std::fs::write(
            vault.path("applets/test-feder/applet.js"),
            "Kit.start({});\n",
        )
        .unwrap();
        (dir, vault)
    }

    fn tafel(vault: &Vault, titel: &str, thema: Option<&str>, wann: &str) -> String {
        let jetzt = DateTime::parse_from_rfc3339(wann).unwrap();
        let neu = tafeln::neu(
            vault,
            titel,
            tafeln::Quelle::Html("<p>Hallo</p>"),
            thema,
            &[],
            jetzt,
        )
        .unwrap();
        tafeln::schreiben(vault, &neu).unwrap().id
    }

    fn ziele(t: &Thema) -> Vec<(Art, &str)> {
        t.eintraege
            .iter()
            .map(|e| (e.art, e.ziel.as_str()))
            .collect()
    }

    #[test]
    fn tafeln_und_applets_beim_thema_neueste_zuerst() {
        let (_d, v) = vault();
        let alt = tafel(&v, "Erste", Some(FEDERPENDEL), "2026-11-01T10:00:00+01:00");
        let neu = tafel(&v, "Zweite", Some(FEDERPENDEL), "2026-11-09T10:00:00+01:00");
        let liste = liste(&v, FACH).unwrap().unwrap();
        assert_eq!(liste.len(), 1);
        assert_eq!(liste[0].thema.as_deref(), Some(FEDERPENDEL));
        assert_eq!(
            ziele(&liste[0]),
            vec![
                (Art::Tafel, neu.as_str()),
                (Art::Tafel, alt.as_str()),
                (Art::Applet, "test-feder")
            ]
        );
        assert_eq!(liste[0].eintraege[0].datum.as_deref(), Some("2026-11-09"));
        assert_eq!(liste[0].eintraege[0].titel, "Zweite");
        assert_eq!(liste[0].eintraege[2].datum, None);
        assert_eq!(liste[0].eintraege[2].kaputt, None);
    }

    #[test]
    fn nach_der_zeit_nicht_nach_dem_text_auch_mit_anderer_zone() {
        let (_d, v) = vault();
        // As text the first is later; in UTC it is 2026-11-01T19:30Z, before 22:00Z.
        let frueher = tafel(&v, "Osten", Some(FEDERPENDEL), "2026-11-02T00:30:00+05:00");
        let spaeter = tafel(&v, "Westen", Some(FEDERPENDEL), "2026-11-01T22:00:00+00:00");
        let liste = liste(&v, FACH).unwrap().unwrap();
        assert_eq!(
            ziele(&liste[0])[..2],
            [
                (Art::Tafel, spaeter.as_str()),
                (Art::Tafel, frueher.as_str())
            ]
        );
    }

    #[test]
    fn eine_kaputte_tafel_steht_markiert_in_der_liste() {
        let (_d, v) = vault();
        let gut = tafel(&v, "Gut", Some(FEDERPENDEL), "2026-11-01T10:00:00+01:00");
        let kaputt = tafel(&v, "Kaputt", None, "2026-11-02T10:00:00+01:00");
        let ordner = std::fs::read_dir(v.path("tafeln"))
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| {
                p.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with(&kaputt)
            })
            .unwrap();
        // Not UTF-8: the frontmatter cannot be read at all.
        std::fs::write(ordner.join("tafel.md"), b"\xff\xfe---\n").unwrap();
        let liste = liste(&v, FACH).unwrap().unwrap();
        let ohne = liste.iter().find(|t| t.thema.is_none()).unwrap();
        let e = ohne.eintraege.iter().find(|e| e.art == Art::Tafel).unwrap();
        assert!(ordner.ends_with(&e.ziel) && e.titel == e.ziel, "{e:?}");
        assert!(e.kaputt.is_some(), "{e:?}");
        let beim_thema = &liste[0].eintraege[0];
        assert_eq!(
            (beim_thema.ziel.as_str(), &beim_thema.kaputt),
            (gut.as_str(), &None)
        );
    }

    #[test]
    fn ohne_thema_zuletzt_und_fremde_themen_nicht() {
        let (_d, v) = vault();
        // A topic of another subject.
        let fremd = "01M61H2CKRFX9D24ABQ3HJ2CNE";
        std::fs::create_dir_all(v.path("faecher/01M61H2CE45YKR6N0PCTWSMM3D-anderes/themen"))
            .unwrap();
        std::fs::write(
            v.path("faecher/01M61H2CE45YKR6N0PCTWSMM3D-anderes/fach.md"),
            "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: fach\nschema: 1\ntitel: Anderes\n---\n",
        )
        .unwrap();
        std::fs::write(
            v.path(&format!(
                "faecher/01M61H2CE45YKR6N0PCTWSMM3D-anderes/themen/{fremd}-fremd.md"
            )),
            format!("---\nid: {fremd}\ntyp: thema\nschema: 1\ntitel: Fremd\n---\n"),
        )
        .unwrap();
        tafel(&v, "Fremd", Some(fremd), "2026-11-02T10:00:00+01:00");
        let ohne = tafel(&v, "Ohne", None, "2026-11-03T10:00:00+01:00");
        let weg = tafel(
            &v,
            "Thema gelöscht",
            Some(FEDERPENDEL),
            "2026-11-04T10:00:00+01:00",
        );
        // Its topic is gone since: the tafel belongs to no subject any more.
        let datei = tafeln::liste(&v, None)
            .unwrap()
            .into_iter()
            .find(|t| t.id == weg)
            .unwrap();
        let pfad = v.path(&format!("{}/tafel.md", datei.ordner));
        let text = std::fs::read_to_string(&pfad).unwrap();
        std::fs::write(
            &pfad,
            text.replace(FEDERPENDEL, "01M61H2CKRFX9D24ABQ3HJ2CNZ"),
        )
        .unwrap();
        let liste = liste(&v, FACH).unwrap().unwrap();
        assert_eq!(liste.len(), 2);
        assert_eq!(liste[0].thema.as_deref(), Some(FEDERPENDEL));
        assert_eq!(ziele(&liste[0]), vec![(Art::Applet, "test-feder")]);
        assert_eq!(liste[1].thema, None);
        assert_eq!(
            ziele(&liste[1]),
            vec![(Art::Tafel, weg.as_str()), (Art::Tafel, ohne.as_str())]
        );
    }

    #[test]
    fn unbekanntes_fach() {
        let (_d, v) = vault();
        assert_eq!(liste(&v, "01M61H2CE45YKR6N0PCTWSMM3Z").unwrap(), None);
    }
}
