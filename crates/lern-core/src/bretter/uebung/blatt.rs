//! The solution sheet during the exercise (0.8.21, T1a): the one way the tutor of the app and
//! Claude over the bridge carry the sheet on. Every line passes the gate of K2
//! ([`super::pruefe_zeile`]) first and is then written only through `loesungsblatt::kern` (K1),
//! so a refusal says, word for word, what is missing. And where the open exercise stands, for
//! `wo_bin_ich`, so a tutor outside the app knows it without asking.

use std::collections::HashSet;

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
    let mut pfade: Vec<std::path::PathBuf> = eintraege
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| !n.starts_with('.') && n.ends_with(".json"))
                && p.is_file()
        })
        .collect();
    pfade.sort();
    for p in pfade {
        // A broken file is `lern pruefe`'s to report; here it is only not this sheet.
        let Ok(b) = std::fs::read_to_string(&p)
            .map_err(|_| ())
            .and_then(|t| serde_json::from_str::<Loesungsblatt>(&t).map_err(|_| ()))
        else {
            continue;
        };
        if b.brett == brett {
            if let Some(blatt) = loesungsblatt::kern::stand(vault, b.id)? {
                return Ok(Some(blatt));
            }
        }
    }
    Ok(None)
}

/// Size of a task's sheet tile in board units: an A4 page 800 px wide (matching 96 DPI A4 794 × 1123 px); it grows with its lines.
const KACHEL: [f64; 2] = [80.0, 113.0];

/// Distinct tasks of the sheet in order of appearance (NO9c). Returns `[None]` (one whole-sheet
/// tile) when the sheet has no sections or starts with an untagged section; otherwise returns only
/// the distinct `Some(nr)` tasks, because later untagged sections belong to the preceding task
/// (`uebung::aufgabe_abschnitte`, `Loesungsblatt.tsx`).
pub(super) fn aufgaben(b: &Loesungsblatt) -> Vec<Option<String>> {
    if b.abschnitte
        .first()
        .and_then(|a| a.aufgabe.as_deref())
        .is_none()
    {
        return vec![None];
    }
    let mut out: Vec<Option<String>> = Vec::new();
    for nr in b.abschnitte.iter().filter_map(|a| a.aufgabe.as_deref()) {
        if !out.iter().any(|x| x.as_deref() == Some(nr)) {
            out.push(Some(nr.to_string()));
        }
    }
    out
}

/// Marks a statement longer than a tile's text may be.
pub(super) const GEKUERZT: &str = "[Gekürzt: der ganze Text steht im Original.]";

fn kuerze_angabe(text: String, max: usize) -> String {
    if text.chars().count() <= max {
        return text;
    }
    let platz = max.saturating_sub(GEKUERZT.chars().count() + 1);
    let kurz: String = text.chars().take(platz).collect();
    if kurz.is_empty() {
        GEKUERZT.chars().take(max).collect()
    } else {
        format!("{kurz}\n{GEKUERZT}")
    }
}

/// The statement of task `nr` word for word from the sheet, a PDF or a note (#2711).
fn original_angabe(vault: &Vault, pfad: &str, ort: &std::path::Path, nr: u32) -> Option<String> {
    let text = if pfad.to_ascii_lowercase().ends_with(".pdf") {
        crate::pdftext::aufgabe::wortlaut(vault, pfad, nr).ok()??
    } else if plan::ist_bild_quelle(pfad) {
        return None;
    } else {
        let notiz = std::fs::read_to_string(ort).ok()?;
        crate::pdftext::aufgabe::wortlaut_aus(&[&notiz], nr)?
    };
    Some(kuerze_angabe(text, crate::bretter::MAX_TEXT))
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

/// The newest still-running exercise on an existing board.
pub fn offene(vault: &Vault) -> Result<Option<OffeneUebung>> {
    let log = protokoll::lesen_ref(vault, None)?;
    let mut gesehen = HashSet::new();
    for start in log.iter().rev() {
        if start.get("art").and_then(Value::as_str) != Some("wb_plan")
            || start.get("ablauf").and_then(Value::as_str) != Some("uebung")
        {
            continue;
        }
        let text = |k: &str| start.get(k).and_then(Value::as_str);
        let (Some(brett), Some(id)) = (text("brett"), text("plan")) else {
            continue;
        };
        // Only the newest plan of each board counts, never an older superseded one.
        if !gesehen.insert(brett) {
            continue;
        }
        if plan::laufender_plan(vault, brett)?.as_deref() != Some(id) {
            continue;
        }
        let (_, kopf) = match crate::bretter::finde(vault, brett) {
            Ok(gefunden) => gefunden,
            Err(Error::Rejected(_)) => continue,
            Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::NotFound => {
                continue
            }
            Err(e) => return Err(e),
        };
        let teilaufgabe = teilaufgaben(vault, brett)?
            .into_iter()
            .find(|t| t.jetzt)
            .map(|t| t.name);
        let loesungsblatt = zum_brett(vault, brett)?.map(|b| b.id.to_string());
        return Ok(Some(OffeneUebung {
            brett: brett.to_string(),
            titel: kopf.titel,
            blatt: text("blatt").map(str::to_string),
            teilaufgabe,
            loesungsblatt,
        }));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bretter::uebung::{beginne, weiter, zeile_angesagt, Schreibort, UebungWunsch};
    use crate::loesungsblatt::{Abschnitt, AbschnittArt, Herkunft, Inhalt, Schicht, Zeile};
    use crate::quelltext::SeitenText;

    fn um() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-18T10:00:00+01:00").unwrap()
    }

    fn test_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn abschnitt(aufgabe: Option<&str>) -> Abschnitt {
        Abschnitt {
            id: Id::new(),
            art: AbschnittArt::Schritt,
            aufgabe: aufgabe.map(str::to_string),
            teil: None,
            titel: Some("Schritt".into()),
            zeilen: Vec::new(),
        }
    }

    fn satz_fassung(text: &str, herkunft: Herkunft) -> Fassung {
        Fassung {
            inhalt: Inhalt::Satz {
                text: text.to_string(),
            },
            herkunft,
            skript: None,
        }
    }

    #[test]
    fn zum_brett_ignores_tmp_backup_hidden_dirs_and_broken_json() {
        let (_dir, v) = test_vault();
        let brett = Id::new();
        let echt = kern::anlegen(&v, "Blatt 1", brett, Sprache::De, None, None).unwrap();
        let ordner = v.path(loesungsblatt::ORDNER);

        // Broken JSON sorting before the real file.
        std::fs::write(ordner.join("000-kaputt.json"), "{nicht gueltiges json").unwrap();
        // Directory with .json suffix must be ignored.
        std::fs::create_dir_all(ordner.join("000-ordner.json")).unwrap();

        // Valid JSON for the same board stored under non-.json / hidden / orphaned names.
        let mut fake = echt.clone();
        fake.id = Id::new();
        let fake_json = serde_json::to_string(&fake).unwrap();
        std::fs::write(ordner.join("000-rest.tmp"), &fake_json).unwrap();
        std::fs::write(ordner.join("000-rest.json.tmp"), &fake_json).unwrap();
        std::fs::write(ordner.join("000-rest.json.bak"), &fake_json).unwrap();
        std::fs::write(ordner.join(".000-versteckt.json"), &fake_json).unwrap();
        // Orphaned .json copy whose filename does not match its embedded ID.
        std::fs::write(ordner.join("000-kopie.json"), &fake_json).unwrap();

        let gefunden = zum_brett(&v, &brett.to_string()).unwrap().unwrap();
        assert_eq!(gefunden.id, echt.id);

        // Unknown board returns None; invalid board ID is rejected.
        assert!(zum_brett(&v, &Id::new().to_string()).unwrap().is_none());
        assert!(matches!(
            zum_brett(&v, "keine-ulid"),
            Err(Error::Rejected(_))
        ));
    }

    #[test]
    fn zum_brett_is_deterministic_with_multiple_sheets() {
        let (_dir, v) = test_vault();
        let brett = Id::new();
        let b1 = kern::anlegen(&v, "Alpha", brett, Sprache::De, None, None).unwrap();
        let b2 = kern::anlegen(&v, "Beta", brett, Sprache::De, None, None).unwrap();

        let ordner = v.path(loesungsblatt::ORDNER);
        let mut namen: Vec<String> = std::fs::read_dir(&ordner)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| !n.starts_with('.') && n.ends_with(".json"))
            .collect();
        namen.sort();
        let erwartet = if namen[0].starts_with(&b1.id.to_string()) {
            b1.id
        } else {
            b2.id
        };

        for _ in 0..5 {
            let gefunden = zum_brett(&v, &brett.to_string()).unwrap().unwrap();
            assert_eq!(gefunden.id, erwartet);
        }
    }

    #[test]
    fn aufgaben_handles_none_and_some_consistently_without_loss() {
        let brett = Id::new();

        // Empty sheet -> [None].
        let leer = Loesungsblatt::neu("Leer", brett, Sprache::De);
        assert_eq!(aufgaben(&leer), vec![None]);

        // Only None sections -> deduplicated [None].
        let mut nur_none = Loesungsblatt::neu("Nur None", brett, Sprache::De);
        nur_none.abschnitte = vec![abschnitt(None), abschnitt(None)];
        assert_eq!(aufgaben(&nur_none), vec![None]);

        // Leading None before Some: single whole-sheet tile ([None]), never mixed with task tiles
        // (NO9c: otherwise kachel_legen would lay a whole-sheet tile alongside task tiles).
        let mut none_zuerst = Loesungsblatt::neu("None zuerst", brett, Sprache::De);
        none_zuerst.abschnitte = vec![
            abschnitt(None),
            abschnitt(Some("1")),
            abschnitt(None),
            abschnitt(Some("2")),
            abschnitt(Some("1")),
        ];
        assert_eq!(aufgaben(&none_zuerst), vec![None]);

        // Leading Some followed by None and duplicates: distinct Some(nr) in order of appearance
        // (trailing None sections stay attached to the preceding task in aufgabe_abschnitte).
        let mut some_zuerst = Loesungsblatt::neu("Some zuerst", brett, Sprache::De);
        some_zuerst.abschnitte = vec![
            abschnitt(Some("1")),
            abschnitt(None),
            abschnitt(Some("2")),
            abschnitt(None),
            abschnitt(Some("1")),
        ];
        assert_eq!(
            aufgaben(&some_zuerst),
            vec![Some("1".into()), Some("2".into())]
        );
    }

    #[test]
    fn original_angabe_truncates_multibyte_utf8_cleanly() {
        let (dir, v) = test_vault();
        let notiz_pfad = dir.path().join("blatt.md");
        // Mix of umlauts, Greek letters, and math symbols crossing the truncation boundary.
        let muster = "Änderung Δφ = ∫∂ψ/∂x dx ≤ ∑Ω·ℝ∞ üöß ";
        let lang = format!("Aufgabe 1: {}", muster.repeat(120));
        std::fs::write(&notiz_pfad, &lang).unwrap();

        let text = original_angabe(&v, "T3/blatt.md", &notiz_pfad, 1).unwrap();
        assert!(text.starts_with("Aufgabe 1: Änderung Δφ"));
        assert!(text.ends_with(GEKUERZT));
        assert_eq!(text.chars().count(), crate::bretter::MAX_TEXT);

        // Exact boundary: length == MAX_TEXT is not truncated.
        let genau_prefix = "Aufgabe 1: ";
        let rest_len = crate::bretter::MAX_TEXT - genau_prefix.chars().count();
        let genau = format!("{genau_prefix}{}", "Δ".repeat(rest_len));
        std::fs::write(&notiz_pfad, &genau).unwrap();
        let ungekuerzt = original_angabe(&v, "T3/blatt.md", &notiz_pfad, 1).unwrap();
        assert_eq!(ungekuerzt, genau);
        assert!(!ungekuerzt.ends_with(GEKUERZT));

        // Tiny limit never underflows or splits multi-byte chars.
        let winzig = kuerze_angabe("ÄÖÜΔ∫".repeat(20), 10);
        assert_eq!(winzig.chars().count(), 10);
    }

    #[test]
    fn original_angabe_handles_missing_moved_invalid_and_image_sources() {
        let (dir, v) = test_vault();
        let fehlt = dir.path().join("verschoben.md");
        assert!(original_angabe(&v, "T3/verschoben.md", &fehlt, 1).is_none());

        // Non-UTF-8 note file is handled cleanly without panic.
        let binaer = dir.path().join("kaputt.md");
        std::fs::write(&binaer, [0xff, 0xfe, 0x00, 0x80]).unwrap();
        assert!(original_angabe(&v, "T3/kaputt.md", &binaer, 1).is_none());

        // Valid note file without the requested task number.
        let andere = dir.path().join("andere.md");
        std::fs::write(&andere, "Aufgabe 2: Nur Aufgabe zwei.").unwrap();
        assert!(original_angabe(&v, "T3/andere.md", &andere, 1).is_none());

        // Missing/moved PDF with no extracted pdftext returns None.
        let pdf_fehlt = dir.path().join("fehlt.pdf");
        assert!(original_angabe(&v, "T3/fehlt.pdf", &pdf_fehlt, 1).is_none());

        // Image source returns None even if the file exists.
        let bild = dir.path().join("scan.png");
        std::fs::write(&bild, b"png").unwrap();
        assert!(original_angabe(&v, "T3/scan.png", &bild, 1).is_none());

        // Uppercase .PDF extension resolves through pdftext, and removing the file is safe.
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("T3")).unwrap();
        let pdf_ort = drive.path().join("T3/BLATT.PDF");
        std::fs::write(&pdf_ort, "%PDF").unwrap();
        let vid = crate::dateien::einrichten(&v, drive.path()).unwrap().id;
        crate::dateien::einlesen(&v, vid).unwrap();
        crate::pdftext::ablegen(
            &v,
            "T3/BLATT.PDF",
            &[SeitenText {
                seite: 1,
                text: "Aufgabe 1: Zeige ∫ f(x) dx = α + β.".into(),
            }],
        )
        .unwrap();
        let aus_pdf = original_angabe(&v, "T3/BLATT.PDF", &pdf_ort, 1).unwrap();
        assert_eq!(aus_pdf, "Aufgabe 1: Zeige ∫ f(x) dx = α + β.");

        // Moving/deleting the underlying PDF without cached pdftext returns None cleanly.
        let weg_ort = drive.path().join("T3/weg.pdf");
        std::fs::write(&weg_ort, "%PDF").unwrap();
        crate::dateien::einlesen(&v, vid).unwrap();
        std::fs::remove_file(&weg_ort).unwrap();
        assert!(original_angabe(&v, "T3/weg.pdf", &weg_ort, 1).is_none());
    }

    #[test]
    fn schreiben_anhaengen_and_ersetzen_edge_cases() {
        let (_dir, v) = test_vault();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("T3")).unwrap();
        std::fs::write(drive.path().join("T3/Blatt 1.pdf"), "%PDF").unwrap();
        let vid = crate::dateien::einrichten(&v, drive.path()).unwrap().id;
        crate::dateien::schalter_setzen(&v, vid, "T3", crate::dateien::Schalter::Cortex, true)
            .unwrap();
        crate::dateien::einlesen(&v, vid).unwrap();
        let blatt_id = crate::dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "T3/Blatt 1.pdf")
            .unwrap()
            .kennung
            .to_string();

        let plan_text = "Titel: Blatt 1\n1. Aufgabe 1: Test\n   - a) Teil a";
        let plan = plan::plan_aus(plan_text).unwrap();
        let w = UebungWunsch {
            cortex: Some("T3".into()),
            blatt: blatt_id,
            aufgaben: Vec::new(),
            theorie_zuerst: false,
            selbst: true,
            pruefung: None,
            erzeugen: false,
            vorwissen: None,
            schreibort: Schreibort::App,
        };
        let b = beginne(&v, &w, &plan, um()).unwrap();
        let brett = b.kopf.id.as_str();
        weiter(&v, brett, um()).unwrap();

        // Hint without a sheet is rejected.
        assert!(matches!(
            hinweis(
                &v,
                brett,
                Anker {
                    zeile: Id::new(),
                    ausschnitt: None,
                },
                "Hinweis"
            ),
            Err(Error::Rejected(_))
        ));

        // Announce one line so the K2 gate lets `Herkunft::Angesagt` through.
        zeile_angesagt(&v, brett, "Erster Ansatz.", None, um()).unwrap();

        // First line without `sprache` is rejected.
        let err = schreiben(
            &v,
            brett,
            Tat::Anhaengen(Wohin::Neu {
                art: AbschnittArt::Schritt,
                aufgabe: Some("1".into()),
                teil: Some("a".into()),
                titel: Some("Ansatz".into()),
            }),
            satz_fassung("Erster Ansatz.", Herkunft::Angesagt),
            None,
            um(),
        )
        .unwrap_err();
        assert!(matches!(err, Error::Rejected(_)));

        // Appending first line with `sprache` creates the sheet and the line.
        let (blatt1, z1) = schreiben(
            &v,
            brett,
            Tat::Anhaengen(Wohin::Neu {
                art: AbschnittArt::Schritt,
                aufgabe: Some("1".into()),
                teil: Some("a".into()),
                titel: Some("Ansatz".into()),
            }),
            satz_fassung("Erster Ansatz.", Herkunft::Angesagt),
            Some(Sprache::De),
            um(),
        )
        .unwrap();
        assert_eq!(blatt1.abschnitte.len(), 1);
        assert_eq!(blatt1.abschnitte[0].zeilen.len(), 1);

        // Appending another line with `Wohin::Unten` extends the last section.
        zeile_angesagt(&v, brett, "Zweite Zeile.", None, um()).unwrap();
        let (blatt2, z2) = schreiben(
            &v,
            brett,
            Tat::Anhaengen(Wohin::Unten),
            satz_fassung("Zweite Zeile.", Herkunft::Angesagt),
            None,
            um(),
        )
        .unwrap();
        assert_eq!(blatt2.abschnitte[0].zeilen.len(), 2);
        assert_ne!(z1, z2);

        // Replacing an unknown line ID is rejected.
        let err = schreiben(
            &v,
            brett,
            Tat::Ersetzen(Id::new()),
            satz_fassung("Korrektur.", Herkunft::TutorHinweis),
            None,
            um(),
        )
        .unwrap_err();
        assert!(matches!(err, Error::Rejected(_)));

        // Replacing an existing line keeps the previous version in `vorher`.
        let (blatt3, z_ersetzt) = schreiben(
            &v,
            brett,
            Tat::Ersetzen(z1),
            satz_fassung("Korrigierter Ansatz.", Herkunft::TutorHinweis),
            None,
            um(),
        )
        .unwrap();
        assert_eq!(z_ersetzt, z1);
        assert_eq!(blatt3.abschnitte[0].zeilen[0].vorher.len(), 1);
        assert_eq!(
            blatt3.abschnitte[0].zeilen[0].fassung.inhalt,
            Inhalt::Satz {
                text: "Korrigierter Ansatz.".into()
            }
        );

        // Prepared sheet (LZ1): appending is refused, replacing in place succeeds.
        let b2 = beginne(&v, &w, &plan, um()).unwrap();
        let brett2 = b2.kopf.id.as_str();
        weiter(&v, brett2, um()).unwrap();
        let z_vorb = Id::new();
        let abschn = Abschnitt {
            id: Id::new(),
            art: AbschnittArt::Schritt,
            aufgabe: Some("1".into()),
            teil: Some("a".into()),
            titel: Some("Schritt".into()),
            zeilen: vec![Zeile {
                id: z_vorb,
                fassung: satz_fassung("Vorbereitete Zeile.", Herkunft::Vorbereitet),
                vorher: Vec::new(),
                schicht: Some(Schicht::Ansatz),
                verdeckt: true,
                pruef_siegel: None,
            }],
        };
        kern::anlegen_vorbereitet(
            &v,
            "Blatt 1",
            brett_id(brett2).unwrap(),
            Sprache::De,
            None,
            None,
            vec![abschn],
        )
        .unwrap();

        zeile_angesagt(&v, brett2, "Darf nicht angehaengt werden.", None, um()).unwrap();
        let err = schreiben(
            &v,
            brett2,
            Tat::Anhaengen(Wohin::Unten),
            satz_fassung("Darf nicht angehaengt werden.", Herkunft::Angesagt),
            None,
            um(),
        )
        .unwrap_err();
        assert!(matches!(err, Error::Rejected(_)));

        let (blatt_v, id_v) = schreiben(
            &v,
            brett2,
            Tat::Ersetzen(z_vorb),
            satz_fassung("Angepasste Zeile.", Herkunft::TutorHinweis),
            None,
            um(),
        )
        .unwrap();
        assert_eq!(id_v, z_vorb);
        assert_eq!(blatt_v.abschnitte[0].zeilen[0].vorher.len(), 1);
    }

    fn uebung_setup() -> (tempfile::TempDir, tempfile::TempDir, Vault, UebungWunsch) {
        let (dir, v) = test_vault();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("T3")).unwrap();
        std::fs::write(drive.path().join("T3/Blatt 1.pdf"), "%PDF").unwrap();
        let vid = crate::dateien::einrichten(&v, drive.path()).unwrap().id;
        crate::dateien::schalter_setzen(&v, vid, "T3", crate::dateien::Schalter::Cortex, true)
            .unwrap();
        crate::dateien::einlesen(&v, vid).unwrap();
        let blatt_id = crate::dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "T3/Blatt 1.pdf")
            .unwrap()
            .kennung
            .to_string();
        let w = UebungWunsch {
            cortex: Some("T3".into()),
            blatt: blatt_id,
            aufgaben: Vec::new(),
            theorie_zuerst: false,
            selbst: true,
            pruefung: None,
            erzeugen: false,
            vorwissen: None,
            schreibort: Schreibort::App,
        };
        (dir, drive, v, w)
    }

    #[test]
    fn offene_finds_earlier_open_exercise_after_newer_board_deleted() {
        let (_dir, _drive, v, w) = uebung_setup();
        let plan_a = plan::plan_aus("Titel: Blatt A\n1. Aufgabe 1: Test\n   - a) Teil a").unwrap();
        let plan_b = plan::plan_aus("Titel: Blatt B\n1. Aufgabe 1: Test\n   - a) Teil a").unwrap();

        let a = beginne(&v, &w, &plan_a, um()).unwrap();
        let brett_a = a.kopf.id.as_str();
        weiter(&v, brett_a, um()).unwrap();

        let b = beginne(&v, &w, &plan_b, um()).unwrap();
        let brett_b = b.kopf.id.as_str();
        weiter(&v, brett_b, um()).unwrap();
        assert_eq!(offene(&v).unwrap().unwrap().brett, brett_b);

        crate::bretter::whiteboards::loeschen(&v, brett_b).unwrap();
        let gefunden = offene(&v).unwrap().unwrap();
        assert_eq!(gefunden.brett, brett_a);
        assert_eq!(gefunden.titel, "Blatt A");
    }

    #[test]
    fn offene_finds_earlier_open_exercise_after_newer_board_finished() {
        let (_dir, _drive, v, w) = uebung_setup();
        let plan_a = plan::plan_aus("Titel: Blatt A\n1. Aufgabe 1: Test\n   - a) Teil a").unwrap();
        let plan_b = plan::plan_aus("Titel: Blatt B\n1. Aufgabe 1: Test\n   - a) Teil a").unwrap();

        let a = beginne(&v, &w, &plan_a, um()).unwrap();
        let brett_a = a.kopf.id.as_str();
        weiter(&v, brett_a, um()).unwrap();

        let b = beginne(&v, &w, &plan_b, um()).unwrap();
        let brett_b = b.kopf.id.as_str();
        weiter(&v, brett_b, um()).unwrap();
        assert_eq!(offene(&v).unwrap().unwrap().brett, brett_b);

        crate::bretter::uebung::zeitdruck(&v, brett_b, um()).unwrap();
        let gefunden = offene(&v).unwrap().unwrap();
        assert_eq!(gefunden.brett, brett_a);
        assert_eq!(gefunden.titel, "Blatt A");
    }

    #[test]
    fn offene_does_not_fall_back_to_older_plan_on_same_board() {
        let (_dir, _drive, v, w) = uebung_setup();
        let plan_a = plan::plan_aus("Titel: Blatt A\n1. Aufgabe 1: Test\n   - a) Teil a").unwrap();

        let a = beginne(&v, &w, &plan_a, um()).unwrap();
        let brett_a = a.kopf.id.as_str();
        weiter(&v, brett_a, um()).unwrap();

        // Append a newer exercise plan on the same board and finish it without closing the older one.
        let mut neuer_plan = protokoll::lesen(&v, Some(brett_a))
            .unwrap()
            .into_iter()
            .find(|e| e.get("art").and_then(Value::as_str) == Some("wb_plan"))
            .unwrap();
        let neue_id = Id::new().to_string();
        neuer_plan.insert("plan".into(), json!(neue_id));
        protokoll::schreibe(&v, neuer_plan, um()).unwrap();
        let ende = json!({"art": "wb_plan_ende", "brett": brett_a, "plan": neue_id});
        protokoll::schreibe(&v, ende.as_object().unwrap().clone(), um()).unwrap();

        assert!(offene(&v).unwrap().is_none());
    }
}
