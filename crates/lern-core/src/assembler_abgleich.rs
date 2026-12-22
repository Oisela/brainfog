//! Assembler-Abgleich (0.9, WBA2): a deterministic local snapshot of a board before the tutor
//! assembles it, shown in the preparation window („G1–G6
//! Assembler-Einblick“). It checks the board geometry (Matrix-Raster cells, tile sizes, letters,
//! shared calculation frames) and what each of the six memories has to offer (G1 Gold-Kern ·
//! G2 Vorlagen · G3 Stil · G4 Fächer · G5 Stand · G6 Pflege). Only counts and fixed rules, no
//! model and no time: the same vault gives the same snapshot.

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::{Map, Value};

use crate::bretter::{self, matrix, BrettStand};
use crate::{Result, Vault};

/// The snapshot of one board.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AssemblerAbgleich.ts"))]
pub struct Abgleich {
    pub brett: String,
    /// Lying elements, strokes not counted.
    pub kacheln: u32,
    /// Of them in a Matrix-Raster cell.
    pub matrix_kacheln: u32,
    /// Names of the rasters, sorted; a cell without `raster` belongs to `""`.
    pub raster: Vec<String>,
    /// What breaks the geometry rules, in board order.
    pub befunde: Vec<String>,
    /// G1 to G6, in this order.
    pub gedaechtnisse: Vec<Gedaechtnis>,
    /// No finding and every memory fine.
    pub ok: bool,
}

/// What one memory holds for this board.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AssemblerGedaechtnis.ts"))]
pub struct Gedaechtnis {
    /// `G1` … `G6`.
    pub id: String,
    pub name: String,
    /// Where it comes from: the app or folders of the vault.
    pub quelle: String,
    /// Entries found there.
    pub anzahl: u32,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub befund: Option<String>,
}

/// The snapshot of board `brett`.
pub fn abgleich(vault: &Vault, brett: &str) -> Result<Abgleich> {
    let st = bretter::lesen(vault, brett)?;
    Ok(aus_stand(&st, gedaechtnisse(vault, &st)))
}

/// The snapshot from a board's state and the memories found for it.
pub fn aus_stand(st: &BrettStand, gedaechtnisse: Vec<Gedaechtnis>) -> Abgleich {
    let kacheln: Vec<&Map<String, Value>> = st
        .elemente
        .iter()
        .map(|l| &l.element)
        .filter(|e| art(e) != "strich")
        .collect();
    let mut befunde = Vec::new();
    let mut zellen: Vec<(&str, matrix::Zelle)> = Vec::new();
    // Per raster the letters, per calculation frame the cell it lies in.
    let mut buchstaben: BTreeMap<(String, String), &str> = BTreeMap::new();
    let mut rahmen: BTreeMap<String, (&str, Option<matrix::Zelle>)> = BTreeMap::new();
    for el in &kacheln {
        let id = el.get("id").and_then(Value::as_str).unwrap_or_default();
        if !matrix::traegt(art(el)) {
            continue;
        }
        let mx = match matrix::aus(el) {
            Ok(mx) => mx,
            Err(f) => {
                befunde.push(format!("{id}: {f}"));
                continue;
            }
        };
        let zelle = mx.zelle();
        if let Some(z) = &zelle {
            if let Some((andere, _)) = zellen.iter().find(|(_, o)| matrix::ueberlappen(o, z)) {
                befunde.push(format!(
                    "{id}: Zelle {}/{} in Raster „{}“ überlappt {andere}.",
                    z.col, z.row, z.raster
                ));
            }
            let [_, _, breite, hoehe] = matrix::kiste([0.0, 0.0], z);
            for (k, wort, max) in [("b", "breit", breite), ("h", "hoch", hoehe)] {
                if let Some(ist) = el.get(k).and_then(Value::as_f64).filter(|w| *w > max) {
                    befunde.push(format!(
                        "{id}: {ist} {wort}, die Zelle {}×{} nur {max}.",
                        z.b, z.h
                    ));
                }
            }
            zellen.push((id, z.clone()));
        }
        if let Some(b) = &mx.buchstabe {
            let raster = zelle.as_ref().map(|z| z.raster.clone()).unwrap_or_default();
            if let Some(andere) = buchstaben.insert((raster.clone(), b.clone()), id) {
                befunde.push(format!(
                    "{id}: Buchstabe {b} hat in Raster „{raster}“ schon {andere}."
                ));
            }
        }
        if let Some(r) = &mx.rechenrahmen {
            match rahmen.get(r) {
                Some((andere, z)) if *z != zelle => befunde.push(format!(
                    "{id}: Rechenrahmen „{r}“ liegt mit {andere} nicht in derselben Zelle."
                )),
                Some(_) => {}
                None => {
                    rahmen.insert(r.clone(), (id, zelle));
                }
            }
        }
    }
    let mut raster: Vec<String> = zellen.iter().map(|(_, z)| z.raster.clone()).collect();
    raster.sort();
    raster.dedup();
    let ok = befunde.is_empty() && gedaechtnisse.iter().all(|g| g.ok);
    Abgleich {
        brett: st.id.clone(),
        kacheln: kacheln.len() as u32,
        matrix_kacheln: zellen.len() as u32,
        raster,
        befunde,
        gedaechtnisse,
        ok,
    }
}

/// G1 to G6 for board `st`: counts of what each memory holds in the app or the vault. G2 fails
/// when tiles of an unknown kind lie (no template draws them), G4 when the board's Cortex is
/// gone; the others are fine when empty (a new vault has no style or history yet).
pub fn gedaechtnisse(vault: &Vault, st: &BrettStand) -> Vec<Gedaechtnis> {
    let dateien = |ordner: &[&str]| -> u32 {
        ordner
            .iter()
            .filter_map(|o| std::fs::read_dir(vault.root().join(o)).ok())
            .flatten()
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
            .count() as u32
    };
    let g = |id: &str, name: &str, quelle: &str, anzahl: u32, befund: Option<String>| Gedaechtnis {
        id: id.into(),
        name: name.into(),
        quelle: quelle.into(),
        anzahl,
        ok: befund.is_none(),
        befund,
    };
    let kern = (crate::skills::FREI.len() + crate::skills::NACHLADBAR.len()) as u32;
    let fremde = st.fremde.len();
    let cortex_fehlt = st.cortex.as_ref().filter(|c| {
        !vault.root().join(c).is_dir()
            && !vault
                .root()
                .join(crate::cortex::ORDNER)
                .join(format!("{c}.md"))
                .is_file()
    });
    vec![
        g(
            "G1",
            "Gold-Kern",
            "App",
            kern,
            (kern == 0).then(|| "Keine Regie-Bausteine in der App.".into()),
        ),
        g(
            "G2",
            "Vorlagen",
            "App",
            bretter::vorlagen::alle().len() as u32,
            (fremde > 0).then(|| format!("{fremde} Kacheln einer unbekannten Art.")),
        ),
        g(
            "G3",
            "Stil",
            "erfahrungen/, profil/",
            dateien(&[crate::gefuehrt::erfahrungen::ORDNER, "profil"]),
            None,
        ),
        g(
            "G4",
            "Fächer",
            "cortexe/",
            dateien(&[crate::cortex::ORDNER]),
            cortex_fehlt.map(|c| format!("Cortex „{c}“ fehlt im Vault.")),
        ),
        g("G5", "Stand", "sitzungen/", dateien(&["sitzungen"]), None),
        g(
            "G6",
            "Pflege",
            "pflege/, training/",
            dateien(&["pflege", "training"]),
            None,
        ),
    ]
}

fn art(el: &Map<String, Value>) -> &str {
    el.get("art").and_then(Value::as_str).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use chrono::{DateTime, FixedOffset};
    use serde_json::json;

    use super::*;
    use crate::Id;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-12-22T10:00:00+01:00").unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        (d, v)
    }

    fn tafel(extra: Value) -> Value {
        let mut el = json!({"art": "anwendung", "id": Id::new().to_string(), "x": 0, "y": 0,
            "b": 10, "h": 10, "text": "Faraday-Käfig"});
        el.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        el
    }

    fn lege(v: &Vault, brett: &str, el: Value) {
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": el});
        bretter::anhaengen(v, brett, e.as_object().unwrap().clone(), jetzt()).unwrap();
    }

    #[test]
    fn a_clean_matrix_board_gives_the_same_ok_snapshot_twice() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Raster", None, None, None).unwrap();
        lege(
            &v,
            &b.id,
            tafel(
                json!({"raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2, "buchstabe": "A"}),
            ),
        );
        lege(
            &v,
            &b.id,
            tafel(json!({"raster": "1", "col": 2, "row": 0, "buchstabe": "B"})),
        );
        // A calculation and its side formula share one cell.
        for _ in 0..2 {
            lege(
                &v,
                &b.id,
                tafel(json!({"raster": "1", "col": 3, "row": 0, "rechenrahmen": "r"})),
            );
        }
        lege(&v, &b.id, tafel(json!({})));
        let a = abgleich(&v, &b.id).unwrap();
        assert_eq!(a, abgleich(&v, &b.id).unwrap());
        assert_eq!((a.kacheln, a.matrix_kacheln), (5, 4));
        assert_eq!(a.raster, ["1"]);
        assert!(a.befunde.is_empty(), "{:?}", a.befunde);
        let ids: Vec<&str> = a.gedaechtnisse.iter().map(|g| g.id.as_str()).collect();
        assert_eq!(ids, ["G1", "G2", "G3", "G4", "G5", "G6"]);
        assert!(a.ok, "{a:?}");
    }

    #[test]
    fn overlapping_cells_double_letters_too_wide_tiles_and_split_frames_are_found() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Raster", None, None, None).unwrap();
        // Laid by the app (no placement): the snapshot sees what lies, as written.
        lege(
            &v,
            &b.id,
            tafel(
                json!({"raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2, "buchstabe": "A", "rechenrahmen": "r"}),
            ),
        );
        lege(
            &v,
            &b.id,
            tafel(json!({"raster": "1", "col": 1, "row": 1, "buchstabe": "A"})),
        );
        lege(
            &v,
            &b.id,
            tafel(
                json!({"raster": "2", "col": 0, "row": 0, "b": 200, "h": 90, "rechenrahmen": "r"}),
            ),
        );
        let a = abgleich(&v, &b.id).unwrap();
        let alle = a.befunde.join("\n");
        for wort in [
            "überlappt",
            "Buchstabe A",
            "200 breit",
            "90 hoch",
            "Rechenrahmen „r“",
        ] {
            assert!(alle.contains(wort), "{wort}: {alle}");
        }
        assert!(!a.ok);
    }

    #[test]
    fn a_missing_cortex_fails_g4() {
        let (_d, v) = vault();
        let b = bretter::anlegen(&v, "Frei", None, None, None).unwrap();
        let mut st = bretter::lesen(&v, &b.id).unwrap();
        assert!(gedaechtnisse(&v, &st).iter().all(|g| g.ok));
        st.cortex = Some("Optik".into());
        let g4 = gedaechtnisse(&v, &st).remove(3);
        assert_eq!((g4.id.as_str(), g4.ok), ("G4", false));
        std::fs::create_dir_all(v.root().join("Optik")).unwrap();
        assert!(gedaechtnisse(&v, &st)[3].ok);
    }
}
