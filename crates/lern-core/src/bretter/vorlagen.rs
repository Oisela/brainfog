//! Templates for the whiteboard (0.6, K4): tiles the tutor takes and adapts, so he is quick, and
//! what he built before, so it is there at once the second time. A thing he builds is a tafel; a
//! copy goes into `<Cortex>/Applets/` of the Datei-Vault, where the learner finds it in the
//! explorer. See `docs/format/whiteboard.md`, „Vorlagen“.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::abgelehnt;
use crate::atomic::write_atomic;
use crate::error::{Error, Result};
use crate::tafeln::{self, Tafel};
use crate::{dateien, Id, Vault};

/// The folder of a Cortex a built thing goes to (one of [`dateien::CORTEX_ORDNER`]).
pub const APPLETS: &str = "Applets";
/// Built things in one answer: enough to choose, little enough for every turn.
pub const MAX_GEBAUT: usize = 20;

/// A tile template: an element as `brett_block` takes it, with values to adapt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Vorlage {
    pub key: String,
    pub titel: String,
    pub beschreibung: String,
    pub element: Value,
}

/// The templates shipped with the app, in the order they are offered.
pub fn alle() -> Vec<Vorlage> {
    serde_json::from_str(include_str!("vorlagen.json")).expect("checked by the tests")
}

pub fn finde(key: &str) -> Option<Vorlage> {
    alle().into_iter().find(|v| v.key == key)
}

/// Tafels built before, the newest first: all, or with `suche` those whose title holds one of
/// its words (case and umlauts do not count; short words like „ein“ only when there is no other,
/// so „Ohm“ alone still searches).
pub fn gebaut(vault: &Vault, suche: Option<&str>) -> Result<Vec<Tafel>> {
    let gefaltet = dateien::gefaltet(suche.unwrap_or_default());
    let alle: Vec<&str> = gefaltet
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let lang: Vec<&str> = alle
        .iter()
        .copied()
        .filter(|w| w.chars().count() >= 4)
        .collect();
    let woerter = if lang.is_empty() { alle } else { lang };
    Ok(tafeln::liste(vault, None)?
        .into_iter()
        .filter(|t| {
            let titel = dateien::gefaltet(&t.titel);
            woerter.is_empty() || woerter.iter().any(|w| titel.contains(w))
        })
        .take(MAX_GEBAUT)
        .collect())
}

/// Where a built tafel lies in a Cortex.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Abgelegt {
    /// The folder, relative to the Datei-Vault, with `/`.
    pub pfad: String,
    /// The fixed ID of its `tafel.md` there.
    pub datei: Id,
}

/// Copies a tafel into `<cortex>/Applets/<id>-<slug>/` of the Datei-Vault that has this Cortex,
/// as `lern umzug` does, and files it there as `applet`. Only where the switch „Tutor darf hier
/// ablegen“ is on: the Datei-Vault is the learner's own folder. Never overwrites a file.
pub fn ablegen(vault: &Vault, tafel: &Tafel, cortex: &str) -> Result<Abgelegt> {
    let (vid, wurzel) = super::whiteboards::cortex_wurzel(vault, cortex)?.ok_or_else(|| {
        abgelehnt(format!(
            "Einen Cortex „{cortex}“ gibt es auf diesem Gerät nicht."
        ))
    })?;
    let ordner = format!("{cortex}/{APPLETS}");
    if !dateien::schalter(vault, vid, &ordner)?.ablegen {
        return Err(abgelehnt(format!(
            "In {ordner} darf der Tutor nicht ablegen (Einstellungen › Dateien: „Tutor darf hier ablegen“)."
        )));
    }
    let name = tafel
        .ordner
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(&tafel.ordner);
    let pfad = format!("{ordner}/{name}");
    let quelle = vault.root().join(&tafel.ordner);
    let io = |p: &std::path::Path| {
        let path = p.to_path_buf();
        move |source| Error::Io { path, source }
    };
    for e in std::fs::read_dir(&quelle).map_err(io(&quelle))? {
        let e = e.map_err(io(&quelle))?;
        if e.file_type().map_err(io(&e.path()))?.is_file() {
            let ziel = wurzel.join(&pfad).join(e.file_name());
            if ziel.symlink_metadata().is_err() {
                write_atomic(&ziel, &std::fs::read(e.path()).map_err(io(&e.path()))?)?;
            }
        }
    }
    dateien::einlesen(vault, vid)?;
    let mut datei = None;
    for d in dateien::dateien(vault, vid)? {
        let Some(rest) = d.pfad.strip_prefix(&format!("{pfad}/")) else {
            continue;
        };
        if d.art.is_none() {
            dateien::einordnen(vault, vid, d.kennung, "applet", Some(cortex))?;
        }
        if rest == "tafel.md" {
            datei = Some(d.kennung);
        }
    }
    let datei =
        datei.ok_or_else(|| abgelehnt(format!("{pfad}/tafel.md wurde nicht eingelesen")))?;
    Ok(Abgelegt { pfad, datei })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::dateien::Schalter;
    use crate::tafeln::Quelle;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    #[test]
    fn every_template_lies_on_an_empty_board_as_it_is() {
        let (_d, v) = vault();
        let alle = alle();
        let keys: Vec<&str> = alle.iter().map(|t| t.key.as_str()).collect();
        // 0.8.9, R2: no `skizze`, a sketch is an HTML tile (`kachel_bauen`).
        assert_eq!(keys, ["funktion", "herleitung", "3d-feld"]);
        for t in &alle {
            assert!(crate::lernen::gueltiger_applet_key(&t.key), "{}", t.key);
            // As `brett_block` takes it: set right, numbers resolved, placed, checked.
            let mut aufruf = json!({"elemente": [t.element], "block": {"art": "frei"}});
            super::super::block::richte_aufruf(aufruf.as_object_mut().unwrap())
                .unwrap_or_else(|f| panic!("{}: {f}", t.key));
            let mut els: Vec<serde_json::Map<String, Value>> =
                serde_json::from_value(aufruf["elemente"].take()).unwrap();
            let ids: Vec<String> = els.iter().map(|_| Id::new().to_string()).collect();
            for (el, id) in els.iter_mut().zip(&ids) {
                el.insert("id".into(), id.clone().into());
                if let Some(n) = el.get("an").and_then(Value::as_u64) {
                    el.insert("an".into(), ids[n as usize - 1].clone().into());
                }
            }
            let refs: Vec<&serde_json::Map<String, Value>> = els.iter().collect();
            super::super::block::pruefe_skizze(&refs).unwrap();
            super::super::platz::lege(Vec::new(), els.iter_mut().collect())
                .unwrap_or_else(|f| panic!("{}: {f}", t.key));
            let e: Vec<_> = els
                .into_iter()
                .map(|el| {
                    let e = json!({"art": "brett_lege", "element": el, "wer": "tutor"});
                    e.as_object().unwrap().clone()
                })
                .collect();
            let stand =
                super::super::pruefen(&v, None, &e).unwrap_or_else(|f| panic!("{}: {f}", t.key));
            assert_eq!(stand.elemente.len(), e.len(), "{}", t.key);
        }
        assert_eq!(finde("3d-feld").unwrap().element["art"], "dreid");
        assert!(finde("pendel").is_none());
    }

    #[test]
    fn a_built_tafel_goes_into_the_cortex_and_is_found_again() {
        let (_d, v) = vault();
        let jetzt = chrono::Local::now().fixed_offset();
        let neu = tafeln::neu(
            &v,
            "Fadenpendel",
            Quelle::Html("<canvas></canvas><script>let t = 0;</script>"),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = tafeln::schreiben(&v, &neu).unwrap();
        assert_eq!(gebaut(&v, Some("eine Welle")).unwrap(), []);
        assert_eq!(
            gebaut(&v, Some("ein PENDEL")).unwrap(),
            std::slice::from_ref(&tafel)
        );
        assert_eq!(gebaut(&v, None).unwrap(), std::slice::from_ref(&tafel));
        // Audit 0.6, finding 23: a short word alone is still a search, not „all“.
        assert_eq!(gebaut(&v, Some("Ohm")).unwrap(), []);
        assert_eq!(
            gebaut(&v, Some("Fad")).unwrap(),
            std::slice::from_ref(&tafel)
        );
        assert_eq!(gebaut(&v, Some(" ")).unwrap(), std::slice::from_ref(&tafel));

        let e = ablegen(&v, &tafel, "T3").unwrap_err().to_string();
        assert!(e.contains("„T3“ gibt es"), "{e}");

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "T3", Schalter::Cortex, true).unwrap();
        let e = ablegen(&v, &tafel, "T3").unwrap_err().to_string();
        assert!(e.contains("darf der Tutor nicht ablegen"), "{e}");
        assert!(std::fs::read_dir(drive.path().join("T3/Applets"))
            .unwrap()
            .next()
            .is_none());

        dateien::schalter_setzen(&v, vid, "T3", Schalter::Ablegen, true).unwrap();
        let a = ablegen(&v, &tafel, "T3").unwrap();
        let name = tafel.ordner.rsplit('/').next().unwrap();
        assert_eq!(a.pfad, format!("T3/Applets/{name}"));
        for datei in ["tafel.md", "tafel.js"] {
            assert_eq!(
                std::fs::read(drive.path().join(&a.pfad).join(datei)).unwrap(),
                std::fs::read(v.root().join(&tafel.ordner).join(datei)).unwrap()
            );
        }
        let md = dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.kennung == a.datei)
            .unwrap();
        assert_eq!(md.pfad, format!("{}/tafel.md", a.pfad));
        assert_eq!(md.art.as_deref(), Some("applet"));
        assert_eq!(md.cortex.as_deref(), Some("T3"));
        // A second time changes nothing and names the same file.
        assert_eq!(ablegen(&v, &tafel, "T3").unwrap(), a);
    }

    #[test]
    fn ablegen_handles_windows_backslash_tafel_ordner() {
        let (_d, v) = vault();
        let jetzt = chrono::Local::now().fixed_offset();
        let neu = tafeln::neu(
            &v,
            "Fadenpendel",
            Quelle::Html("<canvas></canvas><script>let t = 0;</script>"),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = tafeln::schreiben(&v, &neu).unwrap();
        let name = tafel.ordner.rsplit('/').next().unwrap();

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "T3", Schalter::Cortex, true).unwrap();
        dateien::schalter_setzen(&v, vid, "T3", Schalter::Ablegen, true).unwrap();

        let mut win_tafel = tafel.clone();
        win_tafel.ordner = tafel.ordner.replace('/', "\\");
        let win_quelle = v.root().join(&win_tafel.ordner);
        if !win_quelle.exists() {
            // On Unix `\` is a literal filename character; stage the source folder so `ablegen`
            // can read from it and exercise the `tafel.ordner` basename extraction.
            std::fs::create_dir_all(&win_quelle).unwrap();
            for datei in ["tafel.md", "tafel.js"] {
                std::fs::copy(
                    v.root().join(&tafel.ordner).join(datei),
                    win_quelle.join(datei),
                )
                .unwrap();
            }
        }

        let a = ablegen(&v, &win_tafel, "T3").unwrap();
        assert_eq!(a.pfad, format!("T3/Applets/{name}"));
        for datei in ["tafel.md", "tafel.js"] {
            assert!(drive.path().join(&a.pfad).join(datei).is_file());
        }
    }
}
