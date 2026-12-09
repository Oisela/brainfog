//! The solution sheet during the exercise (0.8.21, T1a): the one way the tutor of the app and
//! Claude over the bridge carry the sheet on. Every line passes the gate of K2
//! ([`super::pruefe_zeile`]) first and is then written only through `loesungsblatt::kern` (K1),
//! so a refusal says, word for word, what is missing. And where the open exercise stands, for
//! `wo_bin_ich`, so a tutor outside the app knows it without asking.

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Value};

use super::{plan, protokoll, teilaufgaben};
use crate::bretter::abgelehnt;
use crate::loesungsblatt::kern::{self, Wer, Wohin};
use crate::loesungsblatt::{self, Anker, Fassung, Loesungsblatt, Sprache};
use crate::{Error, Id, Result, Vault};

/// What the tutor does to a line of the sheet.
#[derive(Debug, Clone, PartialEq)]
pub enum Tat {
    /// At the bottom, or as the first line of a new section.
    Anhaengen(Wohin),
    /// In its place; the old version is kept (mark „geändert“).
    Ersetzen(Id),
}

fn brett_id(brett: &str) -> Result<Id> {
    brett
        .trim()
        .parse()
        .map_err(|_| abgelehnt(format!("Kein Brett mit der ID „{brett}“.")))
}

/// The solution sheet lying on the board, `None` if there is none yet. One exercise has one
/// board (`beginne` always opens a new one), so the board names the sheet.
pub fn zum_brett(vault: &Vault, brett: &str) -> Result<Option<Loesungsblatt>> {
    let brett = brett_id(brett)?;
    let ordner = vault.path(loesungsblatt::ORDNER);
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(source) => {
            return Err(Error::Io {
                path: ordner,
                source,
            })
        }
    };
    for e in eintraege {
        let Ok(e) = e else { continue };
        let p = e.path();
        // A broken file is `lern pruefe`'s to report; here it is only not this sheet.
        let Ok(b) = std::fs::read_to_string(&p)
            .map_err(|_| ())
            .and_then(|t| serde_json::from_str::<Loesungsblatt>(&t).map_err(|_| ()))
        else {
            continue;
        };
        if b.brett == brett {
            return loesungsblatt::kern::stand(vault, b.id);
        }
    }
    Ok(None)
}

/// Size of the sheet's tile in board units: an A4 page 600 px wide; it grows with its lines.
const KACHEL: [f64; 2] = [60.0, 85.0];

/// Most columns a sheet's tile gets: four tasks side by side still read at 100 %.
const MAX_SPALTEN: usize = 4;

/// The columns of the sheet's tile (NO9), counted exactly as the app groups them (`spalten` in
/// `Loesungsblatt.tsx`): the first section opens a column; a later one opens the next only when
/// it names a task other than the one its column began with. At least 1, at most [`MAX_SPALTEN`].
pub(super) fn spalten(b: &Loesungsblatt) -> usize {
    spalten_von(b.abschnitte.iter().map(|a| a.aufgabe.as_deref())).clamp(1, MAX_SPALTEN)
}

/// [`spalten`] on the tasks of the sections, in order, without the bounds.
pub(super) fn spalten_von<'a>(aufgaben: impl Iterator<Item = Option<&'a str>>) -> usize {
    let mut n = 0;
    let mut anfang: Option<&str> = None;
    for nr in aufgaben {
        if n == 0 || nr.is_some() && nr != anfang {
            n += 1;
            anfang = nr;
        }
    }
    n
}

/// Lays the tile of the sheet on its board unless one lies there (0.8.21, A2a): placed as the
/// tutor's tiles are, below what lies, so the app shows the sheet from its first line on. Asked
/// at every line, so a sheet whose tile is gone (or never came) gets it back.
pub(super) fn kachel_legen(
    vault: &Vault,
    brett: &str,
    blatt: Id,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let st = crate::bretter::lesen(vault, brett)?;
    let ziel = blatt.to_string();
    if st.elemente.iter().any(|l| {
        l.element.get("art").and_then(Value::as_str) == Some("loesungsblatt")
            && l.element.get("ziel").and_then(Value::as_str) == Some(ziel.as_str())
    }) {
        return Ok(());
    }
    let liegt = crate::bretter::platz::liegt(&st, &crate::bretter::gezeigt(vault, brett, jetzt));
    // NO9: one column per task of the sheet, side by side (the app lays them so).
    let spalten = kern::stand(vault, blatt)?.map_or(1, |b| spalten(&b));
    let mut el = json!({"art": "loesungsblatt", "id": Id::new().to_string(),
        "ziel": blatt.to_string(), "x": 0, "y": 0, "b": KACHEL[0] * spalten as f64,
        "h": KACHEL[1]});
    let m = el.as_object_mut().expect("an object");
    crate::bretter::platz::lege(liegt, vec![m]).map_err(abgelehnt)?;
    let e = json!({"art": "brett_lege", "element": el, "wer": "tutor"});
    let Value::Object(e) = e else { unreachable!() };
    crate::bretter::anhaengen(vault, brett, e, jetzt).map(drop)
}

/// The sheet of the board, laid out on the first line: titled like the board, in `sprache`,
/// with its tile on the board.
fn blatt_holen(
    vault: &Vault,
    brett: &str,
    sprache: Option<Sprache>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Loesungsblatt> {
    if let Some(b) = zum_brett(vault, brett)? {
        kachel_legen(vault, brett, b.id, jetzt)?;
        return Ok(b);
    }
    let Some(sprache) = sprache else {
        return Err(abgelehnt(
            "Auf diesem Whiteboard liegt noch kein Lösungsblatt. Gib bei der ersten Zeile \
             `sprache` mit, die Sprache des Aufgabenblatts (`de` oder `en`).",
        ));
    };
    let (_, kopf) = crate::bretter::finde(vault, brett)?;
    let plan = plan::laufender_plan(vault, brett)?.and_then(|p| p.parse().ok());
    let b = kern::anlegen(vault, &kopf.titel, brett_id(brett)?, sprache, None, plan)?;
    kachel_legen(vault, brett, b.id, jetzt)?;
    Ok(b)
}

/// Writes one line on the sheet of the exercise on `brett`: first the gate of K2 with its
/// `herkunft` (refused with the reason, nothing written), then K1. Gives the sheet as written
/// and the ID of the line.
pub fn schreiben(
    vault: &Vault,
    brett: &str,
    tat: Tat,
    fassung: Fassung,
    sprache: Option<Sprache>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Loesungsblatt, Id)> {
    let ersetzt = matches!(tat, Tat::Ersetzen(_));
    super::pruefe_zeile(vault, brett, fassung.herkunft, ersetzt)?;
    let b = blatt_holen(vault, brett, sprache, jetzt)?;
    // LZ1: the whole solution already stands; his lines uncover it, nothing is added below.
    if matches!(tat, Tat::Anhaengen(_)) && super::loesung::vorbereitet(&b) {
        return Err(abgelehnt(
            "Die ganze Lösung steht schon verdeckt auf dem Lösungsblatt. Seine Zeile deckt sie \
             auf (`zeile_angesagt` mit `formel`), „Weiter“ deckt die nächste Stufe auf. Ändern \
             nur an ihrer Stelle mit `ersetzt` und `herkunft` `tutor_hinweis`; zeigen mit \
             `loesungsblatt_hinweis` an der Zeile.",
        ));
    }
    match tat {
        Tat::Anhaengen(wohin) => kern::anhaengen(vault, b.id, wohin, fassung, jetzt),
        Tat::Ersetzen(zeile) => {
            let vorbereitet = super::loesung::vorbereitet(&b);
            let r = kern::ersetzen(vault, b.id, zeile, fassung, jetzt).map(|b| (b, zeile))?;
            // NO9: a prepared step written out anew is help at the part, for the close.
            if vorbereitet {
                super::vermerk::ersetzt(vault, brett, jetzt)?;
            }
            Ok(r)
        }
    }
}

/// A hint of the tutor's at a line, optionally at a circled part of its formula. Notes are
/// the user's alone; the tutor never touches them.
pub fn hinweis(
    vault: &Vault,
    brett: &str,
    anker: Anker,
    text: &str,
) -> Result<(Loesungsblatt, Id)> {
    let b = zum_brett(vault, brett)?
        .ok_or_else(|| abgelehnt("Auf diesem Whiteboard liegt noch kein Lösungsblatt."))?;
    kern::notiz(vault, b.id, Wer::Tutor, anker, text)
}

/// The exercise open now, for `wo_bin_ich`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OffeneUebung {
    /// The board of the exercise: `brett` of every tool of the exercise.
    pub brett: String,
    /// Title of the board, e.g. „Blatt 8“.
    pub titel: String,
    /// File name of the exercise sheet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blatt: Option<String>,
    /// The part it is at, e.g. „Aufgabe 1: Doppler, a)“; `None` when every part is done.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub teilaufgabe: Option<String>,
    /// ID of the solution sheet, once there is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loesungsblatt: Option<String>,
}

/// The exercise begun last, if it is still running.
pub fn offene(vault: &Vault) -> Result<Option<OffeneUebung>> {
    let log = protokoll::lesen_ref(vault, None)?;
    let Some(start) = log
        .iter()
        .rev()
        .find(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_plan")
                && e.get("ablauf") == Some(&json!("uebung"))
        })
        .cloned()
    else {
        return Ok(None);
    };
    let text = |k: &str| start.get(k).and_then(Value::as_str).map(str::to_string);
    let (Some(brett), Some(id)) = (text("brett"), text("plan")) else {
        return Ok(None);
    };
    if plan::laufender_plan(vault, &brett)?.as_deref() != Some(id.as_str()) {
        return Ok(None);
    }
    let (_, kopf) = crate::bretter::finde(vault, &brett)?;
    let teilaufgabe = teilaufgaben(vault, &brett)?
        .into_iter()
        .find(|t| t.jetzt)
        .map(|t| t.name);
    let loesungsblatt = zum_brett(vault, &brett)?.map(|b| b.id.to_string());
    Ok(Some(OffeneUebung {
        brett,
        titel: kopf.titel,
        blatt: text("blatt"),
        teilaufgabe,
        loesungsblatt,
    }))
}
