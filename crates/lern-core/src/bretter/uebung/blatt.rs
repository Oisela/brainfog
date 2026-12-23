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
use crate::loesungsblatt::{self, Anker, Fassung, Loesungsblatt, PruefSiegel, Sprache};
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

/// Size of a task's sheet tile in board units: an A4 page 600 px wide; it grows with its lines.
const KACHEL: [f64; 2] = [60.0, 85.0];

/// Distinct tasks of the sheet in order of appearance; `[None]` when the sheet names no task.
pub(super) fn aufgaben(b: &Loesungsblatt) -> Vec<Option<String>> {
    let mut out: Vec<Option<String>> = Vec::new();
    for a in &b.abschnitte {
        if out.is_empty() {
            out.push(a.aufgabe.clone());
        } else if let Some(nr) = &a.aufgabe {
            if !out.iter().any(|x| x.as_deref() == Some(nr.as_str())) {
                out.push(Some(nr.clone()));
            }
        }
    }
    if out.is_empty() {
        out.push(None);
    }
    out
}

/// Marks a statement longer than a tile's text may be.
pub(super) const GEKUERZT: &str = "[Gekürzt: der ganze Text steht im Original.]";

/// The statement of task `nr` word for word from the sheet, a PDF or a note (#2711).
fn original_angabe(vault: &Vault, pfad: &str, ort: &std::path::Path, nr: u32) -> Option<String> {
    let text = if pfad.to_lowercase().ends_with(".pdf") {
        crate::pdftext::aufgabe::wortlaut(vault, pfad, nr).ok()??
    } else if plan::ist_bild_quelle(pfad) {
        return None;
    } else {
        let notiz = std::fs::read_to_string(ort).ok()?;
        crate::pdftext::aufgabe::wortlaut_aus(&[&notiz], nr)?
    };
    let max = crate::bretter::MAX_TEXT;
    if text.chars().count() <= max {
        return Some(text);
    }
    let kurz: String = text
        .chars()
        .take(max - GEKUERZT.chars().count() - 1)
        .collect();
    Some(format!("{kurz}\n{GEKUERZT}"))
}

/// Lays one tile per task of the sheet on its board unless it already lies there (NO9c: one column
/// per task, never all tasks squeezed into one wide tile). Each task tile carries its heading,
/// statement and PDF cut-outs on top of the sheet.
pub(super) fn kachel_legen(
    vault: &Vault,
    brett: &str,
    blatt: Id,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let st = crate::bretter::lesen(vault, brett)?;
    let ziel = blatt.to_string();
    // An unprepared sheet already has a single untagged tile: never lay a second tile when its
    // first task-tagged line is appended later.
    if st.elemente.iter().any(|l| {
        l.element.get("art").and_then(Value::as_str) == Some("loesungsblatt")
            && l.element.get("ziel").and_then(Value::as_str) == Some(ziel.as_str())
            && l.element.get("aufgabe").is_none()
    }) {
        return Ok(());
    }
    let stand = kern::stand(vault, blatt)?;
    let liste = stand.as_ref().map_or_else(|| vec![None], aufgaben);
    let lauf = plan::lauf(vault, brett)?;
    let blatt_datei = stand
        .as_ref()
        .and_then(|b| b.datei.map(|d| d.to_string()))
        .or_else(|| {
            lauf.as_ref().and_then(|l| {
                l.quellen
                    .iter()
                    .find_map(plan::quelle_ort)
                    .map(str::to_string)
            })
        })
        .and_then(|id| plan::datei_von(vault, &id).ok().flatten());

    let hat = |nr: Option<&str>| {
        st.elemente.iter().any(|l| {
            l.element.get("art").and_then(Value::as_str) == Some("loesungsblatt")
                && l.element.get("ziel").and_then(Value::as_str) == Some(ziel.as_str())
                && l.element.get("aufgabe").and_then(Value::as_str) == nr
        })
    };
    let mut vorige: Option<String> = st
        .elemente
        .iter()
        .rev()
        .find(|l| {
            l.element.get("art").and_then(Value::as_str) == Some("loesungsblatt")
                && l.element.get("ziel").and_then(Value::as_str) == Some(ziel.as_str())
        })
        .and_then(|l| l.element.get("id").and_then(Value::as_str))
        .map(str::to_string);

    let mut neu: Vec<Value> = Vec::new();
    for nr in liste {
        if hat(nr.as_deref()) {
            continue;
        }
        let id = Id::new().to_string();
        let mut el = json!({"art": "loesungsblatt", "id": id,
            "ziel": ziel, "x": 0, "y": 0, "b": KACHEL[0], "h": KACHEL[1]});
        let m = el.as_object_mut().expect("an object");
        if let Some(prev) = &vorige {
            m.insert("neben".into(), json!(prev));
        }
        if let Some(nr) = nr {
            m.insert("aufgabe".into(), json!(nr));
            let nr_u32 = super::aufgabe_zahl(&nr);
            let schritt = lauf.as_ref().and_then(|l| {
                nr_u32.and_then(|n| {
                    l.schritte
                        .iter()
                        .find(|s| super::aufgabe_zahl(&s.titel) == Some(n))
                })
            });
            let titel = schritt
                .map(|s| s.titel.clone())
                .unwrap_or_else(|| format!("Aufgabe {nr}"));
            m.insert("titel".into(), json!(titel));
            let original = blatt_datei
                .as_ref()
                .filter(|_| !lauf.as_ref().is_some_and(|l| l.erzeugen))
                .and_then(|(pfad, ort)| original_angabe(vault, pfad, ort, nr_u32?));
            // The tutor's outline only where the sheet itself gives no text (a photo, a scan).
            let angabe = original.or_else(|| {
                schritt
                    .filter(|s| !s.teile.is_empty())
                    .map(|s| s.teile.join("\n"))
            });
            if let Some(a) = angabe {
                m.insert("angabe".into(), json!(a));
            }
            if !lauf.as_ref().is_some_and(|l| l.erzeugen) {
                if let (Some(pfad), Some(n)) = (
                    blatt_datei
                        .as_ref()
                        .map(|(p, _)| p.as_str())
                        .filter(|p| p.to_lowercase().ends_with(".pdf")),
                    nr_u32,
                ) {
                    if let Some(stellen) = crate::pdftext::aufgabe::stellen(vault, pfad, n)
                        .ok()
                        .flatten()
                        .filter(|v| !v.is_empty())
                    {
                        let ausschnitte: Vec<Value> = stellen
                            .into_iter()
                            .map(|st| {
                                json!({"quelle": pfad, "seite": st.seite, "bereich": st.bereich})
                            })
                            .collect();
                        m.insert("ausschnitte".into(), Value::Array(ausschnitte));
                    }
                }
            }
        }
        vorige = Some(id);
        neu.push(el);
    }
    if neu.is_empty() {
        return Ok(());
    }
    let liegt = crate::bretter::platz::liegt(&st, &crate::bretter::gezeigt(vault, brett, jetzt));
    {
        let karten: Vec<&mut serde_json::Map<String, Value>> =
            neu.iter_mut().filter_map(Value::as_object_mut).collect();
        crate::bretter::platz::lege(liegt, karten).map_err(abgelehnt)?;
    }
    for el in neu {
        let e = json!({"art": "brett_lege", "element": el, "wer": "tutor"});
        let Value::Object(e) = e else { unreachable!() };
        crate::bretter::anhaengen(vault, brett, e, jetzt)?;
    }
    Ok(())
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
    schreiben_mit_siegel(vault, brett, tat, fassung, sprache, None, jetzt)
}

/// Like [`schreiben`], storing an optional deterministic [`PruefSiegel`] with the line.
pub fn schreiben_mit_siegel(
    vault: &Vault,
    brett: &str,
    tat: Tat,
    fassung: Fassung,
    sprache: Option<Sprache>,
    pruef_siegel: Option<PruefSiegel>,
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
        Tat::Anhaengen(wohin) => {
            kern::anhaengen_mit_siegel(vault, b.id, wohin, fassung, pruef_siegel, jetzt)
        }
        Tat::Ersetzen(zeile) => {
            let vorbereitet = super::loesung::vorbereitet(&b);
            let r = kern::ersetzen_mit_siegel(vault, b.id, zeile, fassung, pruef_siegel, jetzt)
                .map(|b| (b, zeile))?;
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

/// Subject and sheet math context for deterministic step checking: keeps only the board's active
/// Cortex unit system and operators, then applies SI dimensions from sheet symbols.
pub fn mathe_kontext(
    vault: &Vault,
    brett: &str,
    blatt: Option<&Loesungsblatt>,
) -> Option<crate::cortex::MatheKontext> {
    let basis = crate::bretter::finde(vault, brett)
        .ok()
        .and_then(|(_, kopf)| kopf.cortex)
        .and_then(|name| {
            crate::cortex::alle(vault).ok()?.into_iter().find(|c| {
                c.ordner == name
                    && crate::dateien::schalter(vault, c.datei_vault, &c.ordner)
                        .is_ok_and(|s| s.cortex)
            })
        })
        .and_then(|c| c.angaben.mathe_kontext);
    match blatt {
        Some(b) => b.mathe_kontext(basis.as_ref()),
        None => basis.as_ref().map(crate::loesungsblatt::basis_kontext),
    }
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
