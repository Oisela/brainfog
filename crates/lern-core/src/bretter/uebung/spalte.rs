//! NO9: the main script as a column of the exercise. Where help 1 or the theory first finds the
//! place in the script, the code lays the real PDF tile right beside the solution sheet, open at
//! that page (`pdf` with `seite`), instead of the small page on the side. Its tile is the
//! tutor's: one per script, turned to the new page when it is asked again. Without a sheet tile
//! or without the script among his files it stays the side page, as before.

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

use crate::bretter::{abgelehnt, platz};
use crate::{dateien, Id, Result, Vault};

/// Size of the script's tile in board units: as tall as the sheet's, an A4 page wide.
const KACHEL: [f64; 2] = [80.0, 113.0];

/// The fixed ID of the PDF at `pfad` (path or file ID) in a Datei-Vault of this device.
fn kennung(vault: &Vault, pfad: &str) -> Result<Option<Id>> {
    for dv in dateien::vaults(vault)? {
        if let Some(d) = dateien::dateien(vault, dv.id)?
            .into_iter()
            .find(|d| d.da && (d.pfad == pfad || d.kennung.to_string() == pfad))
        {
            return Ok(Some(d.kennung));
        }
    }
    Ok(None)
}

fn art_ist(el: &serde_json::Map<String, Value>, art: &str) -> bool {
    el.get("art").and_then(Value::as_str) == Some(art)
}

/// Lays (or turns) the script's PDF tile beside the sheet at `seite`, the paragraph `zeile`
/// framed on it (NA1). Prefers the tile of task `aufgabe` when several task sheets lie on the
/// board (NO9c). `true` when it lies there.
pub(super) fn skriptum_legen(
    vault: &Vault,
    brett: &str,
    pfad: &str,
    seite: u32,
    zeile: Option<&str>,
    aufgabe: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<bool> {
    let Some(ziel) = kennung(vault, pfad)? else {
        return Ok(false);
    };
    let ziel = ziel.to_string();
    let st = crate::bretter::lesen(vault, brett)?;
    let blaetter = || {
        st.elemente
            .iter()
            .filter(|l| art_ist(&l.element, "loesungsblatt"))
    };
    let Some(blatt) = aufgabe
        .and_then(|nr| {
            blaetter().find(|l| {
                l.element
                    .get("aufgabe")
                    .and_then(Value::as_str)
                    .is_some_and(|a| {
                        a == nr
                            || super::aufgabe_zahl(a)
                                .is_some_and(|n| Some(n) == super::aufgabe_zahl(nr))
                    })
            })
        })
        .or_else(|| blaetter().next_back())
        .and_then(|l| l.element.get("id").and_then(Value::as_str))
    else {
        return Ok(false);
    };
    let da = st.elemente.iter().find(|l| {
        art_ist(&l.element, "pdf") && l.element.get("ziel").and_then(Value::as_str) == Some(&ziel)
    });
    let markiere = zeile.map_or(Value::Null, |z| json!(z));
    let e = match da {
        Some(l)
            if l.element.get("seite").and_then(Value::as_u64) == Some(seite.into())
                && l.element.get("markiere").unwrap_or(&Value::Null) == &markiere =>
        {
            return Ok(true)
        }
        Some(l) => json!({"art": "brett_aendere", "id": l.element["id"],
            "felder": {"seite": seite, "markiere": markiere}, "wer": "tutor"}),
        None => {
            let liegt = platz::liegt(&st, &crate::bretter::gezeigt(vault, brett, jetzt));
            let mut el = json!({"art": "pdf", "id": Id::new().to_string(), "ziel": ziel,
                "seite": seite, "x": 0, "y": 0, "b": KACHEL[0], "h": KACHEL[1], "neben": blatt});
            let m = el.as_object_mut().expect("an object");
            if let Some(z) = zeile {
                m.insert("markiere".into(), json!(z));
            }
            platz::lege(liegt, vec![m]).map_err(abgelehnt)?;
            json!({"art": "brett_lege", "element": el, "wer": "tutor"})
        }
    };
    let Value::Object(e) = e else { unreachable!() };
    crate::bretter::anhaengen(vault, brett, e, jetzt)?;
    Ok(true)
}
