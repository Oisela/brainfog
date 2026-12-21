//! Past-exam PDF import core (including kept-back / "aufgespart" mode) and
//! outlook × brain-gap matching (`AusblickLuecke`).
//!
//! Keeps import validation, spoiler-free preview filtering, atomic exam creation
//! and gap ranking in `lern-core` so every front end (app, CLI, MCP) obeys the
//! exact same `unberuehrt` lock and honest evidence rules.

use std::collections::BTreeSet;
use std::path::PathBuf;

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};

use crate::altpruefung::{Art, Pruefung};
use crate::atomic::write_atomic_new;
use crate::ausblick::{self, Ausblick, AusblickThema, Einordnung};
use crate::error::{Error, Result};
use crate::frontmatter::Document;
use crate::gehirn::{self, Gewissheit, Koennen, Lernstand, ThemaStand};
use crate::objekte::Typ;
use crate::slug::file_name;
use crate::{uebersicht, Id, Vault};

/// Draft of a past exam to be imported (e.g. extracted from a PDF and editable
/// before saving).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportEntwurf {
    pub fach: String,
    pub titel: String,
    pub datum: Option<NaiveDate>,
    pub pruefer: Option<String>,
    pub dauer_min: Option<u32>,
    #[serde(default)]
    pub hilfsmittel: Vec<String>,
    pub pdf_pfad: Option<String>,
    pub aufgespart: bool,
    pub aufgaben: Vec<ImportAufgabe>,
}

/// One task part inside an [`ImportEntwurf`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportAufgabe {
    pub nr: String,
    pub titel: String,
    pub punkte: f64,
    pub thema: Option<String>,
    pub pdf_seite: Option<u32>,
    pub text: Option<String>,
}

/// Result of saving an imported past exam atomically into the vault.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ImportErgebnis {
    pub id: Id,
    pub pfad: PathBuf,
    pub pruefung: Pruefung,
}

/// One topic combining exam frequency from [`ausblick`] with honest mastery
/// evidence from [`gehirn::lernstand`]. No invented percentages.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AusblickLuecke {
    pub thema: String,
    pub titel: String,
    pub einordnung: Einordnung,
    pub pruefungen: u32,
    pub punkte: f64,
    pub uebungen: u32,
    pub zuletzt: Option<NaiveDate>,
    /// Honest mastery level from the brain (`None` when no brain nodes or evidence exist yet).
    pub koennen: Option<Koennen>,
    pub gewissheit: Gewissheit,
    pub knoten: u32,
    pub kaum: u32,
    pub wackelig: u32,
    pub sitzt: u32,
    /// Whiteboard evidence counts (done alone / total).
    pub belege_allein: u32,
    pub belege_gesamt: u32,
    /// Frequently tested and not yet solid ("oft gefragt + noch schwach").
    pub top_hebel: bool,
}

fn invalid(msg: impl Into<String>) -> Error {
    Error::InvalidPruefung(msg.into())
}

fn hat_steuerzeichen(s: &str) -> bool {
    s.chars().any(char::is_control)
}

/// Validates a relative PDF path/name: rejects path traversal (`..`), absolute
/// paths, backslashes, drive/scheme colons, control chars and non-PDF names.
fn pruefe_pdf_pfad(pfad: &str) -> Result<()> {
    let p = pfad.trim();
    if p.is_empty() {
        return Err(invalid("`pdf_pfad` darf nicht leer sein"));
    }
    if hat_steuerzeichen(p) || p.contains(['\\', ':', '\0', '#', '?']) || p.starts_with('/') {
        return Err(invalid(
            "`pdf_pfad` muss ein relativer PDF-Pfad ohne Backslashes, Doppelpunkt, `#`, `?` oder führendes `/` sein",
        ));
    }
    if p.split('/')
        .any(|seg| seg.is_empty() || seg == "." || seg == ".." || seg.starts_with('.'))
    {
        return Err(invalid(
            "`pdf_pfad` darf kein Path-Traversal (`..`, `.`) und keine versteckten Ordner enthalten",
        ));
    }
    let dateiname = p.rsplit('/').next().unwrap_or("");
    let klein = dateiname.to_ascii_lowercase();
    if dateiname.len() <= ".pdf".len()
        || !klein.ends_with(".pdf")
        || klein.ends_with(".original.pdf")
    {
        return Err(invalid(
            "`pdf_pfad` muss auf `.pdf` enden und darf keine `.original.pdf`-Sicherung sein",
        ));
    }
    Ok(())
}

/// Validates an [`ImportEntwurf`] before previewing or saving.
pub fn entwurf_pruefen(entwurf: &ImportEntwurf) -> Result<()> {
    let fach = entwurf.fach.trim();
    if fach.is_empty() || fach.parse::<Id>().is_err() {
        return Err(invalid("`fach` muss eine gültige Fach-ID sein"));
    }
    let titel = entwurf.titel.trim();
    if titel.is_empty() {
        return Err(invalid("`titel` darf nicht leer sein"));
    }
    if hat_steuerzeichen(titel) {
        return Err(invalid("`titel` darf keine Steuerzeichen enthalten"));
    }
    if let Some(pruefer) = &entwurf.pruefer {
        if hat_steuerzeichen(pruefer) {
            return Err(invalid("`pruefer` darf keine Steuerzeichen enthalten"));
        }
    }
    if let Some(dauer) = entwurf.dauer_min {
        if dauer == 0 {
            return Err(invalid("`dauer_min` muss größer als 0 sein"));
        }
    }
    for h in &entwurf.hilfsmittel {
        if hat_steuerzeichen(h) {
            return Err(invalid("`hilfsmittel` darf keine Steuerzeichen enthalten"));
        }
    }
    if let Some(pdf_pfad) = &entwurf.pdf_pfad {
        pruefe_pdf_pfad(pdf_pfad)?;
    }
    if entwurf.aufgaben.is_empty() {
        return Err(invalid("mindestens eine Aufgabe ist erforderlich"));
    }

    let mut nummern = BTreeSet::new();
    for aufgabe in &entwurf.aufgaben {
        let nr = aufgabe.nr.trim();
        if nr.is_empty() || hat_steuerzeichen(nr) {
            return Err(invalid(
                "Aufgabennummer `nr` darf nicht leer oder ungültig sein",
            ));
        }
        if !nummern.insert(nr.to_string()) {
            return Err(invalid(format!("doppelte Aufgabennummer `{nr}`")));
        }
        if hat_steuerzeichen(&aufgabe.titel) {
            return Err(invalid(format!(
                "Aufgabe `{nr}`: `titel` darf keine Steuerzeichen enthalten"
            )));
        }
        if !aufgabe.punkte.is_finite() || aufgabe.punkte <= 0.0 {
            return Err(invalid(format!(
                "Aufgabe `{nr}`: `punkte` müssen eine endliche Zahl > 0 sein"
            )));
        }
        if let Some(thema) = &aufgabe.thema {
            if hat_steuerzeichen(thema) {
                return Err(invalid(format!(
                    "Aufgabe `{nr}`: `thema` darf keine Steuerzeichen enthalten"
                )));
            }
        }
        if let Some(seite) = aufgabe.pdf_seite {
            if seite == 0 {
                return Err(invalid(format!(
                    "Aufgabe `{nr}`: `pdf_seite` muss mindestens 1 sein"
                )));
            }
        }
    }

    Ok(())
}

/// Returns a preview-safe copy of `entwurf`.
///
/// When `aufgespart == true`, every task's `text` is stripped to `None` so the
/// import dialog only shows metadata (date, examiner, duration, points, task
/// number, topic, PDF page) and never reveals task wording beforehand.
pub fn entwurf_fuer_vorschau(entwurf: &ImportEntwurf) -> ImportEntwurf {
    let mut vorschau = entwurf.clone();
    if vorschau.aufgespart {
        for aufgabe in &mut vorschau.aufgaben {
            aufgabe.titel.clear();
            aufgabe.text = None;
        }
    }
    vorschau
}

fn baue_dokument(id: Id, fach_id: Id, entwurf: &ImportEntwurf) -> Document {
    let titel = entwurf.titel.trim();
    let mut doc = Document::new(id, Typ::Pruefung.as_str(), titel);
    doc.set("fach", fach_id.to_string());
    doc.set("art", "pruefung");
    // Exact flag read by `altpruefung::verdeckt`, `PruefungKurz`, `ausblick::belege` and MCP.
    doc.set("unberuehrt", entwurf.aufgespart);

    if let Some(datum) = entwurf.datum {
        doc.set("datum", datum.format("%Y-%m-%d").to_string());
    }
    if let Some(pruefer) = entwurf
        .pruefer
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        doc.set("prof", pruefer);
    }
    if let Some(dauer) = entwurf.dauer_min {
        doc.set("dauer", u64::from(dauer));
    }

    let gesamt_punkte: f64 = entwurf.aufgaben.iter().map(|a| a.punkte).sum();
    doc.set("max", gesamt_punkte);

    let pdf_pfad = entwurf
        .pdf_pfad
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(pfad) = pdf_pfad {
        doc.set("link", pfad);
    }

    let mut teile = Vec::with_capacity(entwurf.aufgaben.len());
    for aufgabe in &entwurf.aufgaben {
        let mut m = Mapping::new();
        m.insert("nr".into(), Value::String(aufgabe.nr.trim().to_string()));
        m.insert("punkte".into(), Value::from(aufgabe.punkte));
        let aufgabe_titel = aufgabe.titel.trim();
        if !aufgabe_titel.is_empty() {
            m.insert("titel".into(), Value::String(aufgabe_titel.to_string()));
        }
        if let Some(thema) = aufgabe
            .thema
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            m.insert(
                "themen".into(),
                Value::Sequence(vec![Value::String(thema.to_string())]),
            );
        }
        if let (Some(pfad), Some(seite)) = (pdf_pfad, aufgabe.pdf_seite) {
            m.insert("link".into(), Value::String(format!("{pfad}#page={seite}")));
        }
        teile.push(Value::Mapping(m));
    }
    doc.set("teilaufgaben", Value::Sequence(teile));

    let mut body_abschnitte = Vec::new();
    let hilfsmittel: Vec<&str> = entwurf
        .hilfsmittel
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if !hilfsmittel.is_empty() {
        body_abschnitte.push(format!("Erlaubt: {}", hilfsmittel.join(", ")));
    }
    for aufgabe in &entwurf.aufgaben {
        if let Some(text) = aufgabe
            .text
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            body_abschnitte.push(format!("## {}\n\n{text}", aufgabe.nr.trim()));
        }
    }
    if !body_abschnitte.is_empty() {
        doc.body = format!("{}\n", body_abschnitte.join("\n\n"));
    }

    doc
}

/// Validates `entwurf` and writes the past exam atomically into
/// `<fach_dir>/pruefungen/` using the exact `altpruefung` format.
///
/// When `aufgespart == true`, the file is written in one atomic step with
/// `unberuehrt: true` so existing locks in `altpruefung`, `ausblick`,
/// `probepruefung` and `lern-mcp` apply immediately.
pub fn import_speichern(vault: &Vault, entwurf: &ImportEntwurf) -> Result<ImportErgebnis> {
    entwurf_pruefen(entwurf)?;
    if !entwurf.aufgespart {
        if let Some(pdf_pfad) = entwurf
            .pdf_pfad
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if crate::steuerung::pdf_verdeckt(
                &crate::steuerung::zurueckgehaltene_pdfs(vault)?,
                pdf_pfad,
            ) {
                return Err(Error::Rejected(
                    "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt."
                        .into(),
                ));
            }
        }
    }
    let fach_id: Id = entwurf
        .fach
        .trim()
        .parse()
        .map_err(|_| invalid("`fach` muss eine gültige Fach-ID sein"))?;
    let fach_dir = uebersicht::fach_verzeichnis(vault, &fach_id.to_string())?
        .ok_or_else(|| Error::InvalidObject(format!("no fach with id {fach_id}")))?;

    let id = Id::new();
    let doc = baue_dokument(id, fach_id, entwurf);
    let mut pruefung = Pruefung::from_document(&doc)?;
    debug_assert_eq!(pruefung.art, Art::Pruefung);

    let pfad = fach_dir
        .join("pruefungen")
        .join(file_name(&id, entwurf.titel.trim()));
    write_atomic_new(&pfad, doc.render().as_bytes())?;
    if !entwurf.aufgespart {
        if let Some(pdf_pfad) = entwurf.pdf_pfad.as_deref() {
            let _ = crate::aufgaben_cache::erstelle_lokal(
                vault,
                pdf_pfad,
                crate::aufgaben_cache::QuellenArt::Altpruefung,
            );
        }
    } else {
        // Keep the full exam on disk for mock exams, but never return task details or links.
        pruefung.teilaufgaben.clear();
        pruefung.link = None;
        pruefung.quelle = None;
    }

    Ok(ImportErgebnis { id, pfad, pruefung })
}

fn thema_stand_daten(
    stand: Option<&ThemaStand>,
) -> (Option<Koennen>, Gewissheit, u32, u32, u32, u32, u32, u32) {
    let Some(s) = stand else {
        return (None, Gewissheit::Unbekannt, 0, 0, 0, 0, 0, 0);
    };
    let belege_allein = s.anfang.allein + s.durchgerechnet.allein;
    let belege_gesamt = s.anfang.gesamt + s.durchgerechnet.gesamt;
    if s.knoten > 0 {
        return (
            Some(Koennen::aus_staerke(s.staerke)),
            Gewissheit::aus_vertrauen(s.vertrauen),
            s.knoten,
            s.kaum,
            s.wackelig,
            s.sitzt,
            belege_allein,
            belege_gesamt,
        );
    }
    if belege_gesamt > 0 {
        let staerke = s.durchgerechnet.staerke.max(s.anfang.staerke);
        return (
            Some(Koennen::aus_staerke(staerke)),
            Gewissheit::Unsicher,
            0,
            0,
            0,
            0,
            belege_allein,
            belege_gesamt,
        );
    }
    (None, Gewissheit::Unbekannt, 0, 0, 0, 0, 0, 0)
}

fn ist_oft_gefragt(thema: &AusblickThema, ausblick: &Ausblick) -> bool {
    if !ausblick.unsicher {
        return thema.einordnung == Einordnung::Oft;
    }
    ausblick.pruefungen > 0 && thema.pruefungen > 0 && thema.pruefungen * 2 >= ausblick.pruefungen
}

fn schwaeche_faktor(koennen: Option<Koennen>) -> f64 {
    match koennen {
        None | Some(Koennen::Kaum) => 1.0,
        Some(Koennen::Wackelig) => 0.65,
        Some(Koennen::Sitzt) => 0.15,
    }
}

/// Pure calculation combining an [`Ausblick`] with [`Lernstand`], sorted with
/// the strongest leverage topics (`top_hebel: true`) first.
pub fn ausblick_luecken_rechnen(ausblick: &Ausblick, lernstand: &Lernstand) -> Vec<AusblickLuecke> {
    let mut eintraege: Vec<(f64, AusblickLuecke)> = ausblick
        .themen
        .iter()
        .map(|t| {
            let stand = t
                .thema
                .parse::<Id>()
                .ok()
                .and_then(|id| lernstand.thema(id));
            let (koennen, gewissheit, knoten, kaum, wackelig, sitzt, belege_allein, belege_gesamt) =
                thema_stand_daten(stand);
            let schwach = koennen != Some(Koennen::Sitzt);
            let top_hebel = ist_oft_gefragt(t, ausblick) && schwach;
            let hebel = t.gewicht * schwaeche_faktor(koennen);
            (
                hebel,
                AusblickLuecke {
                    thema: t.thema.clone(),
                    titel: t.titel.clone(),
                    einordnung: t.einordnung,
                    pruefungen: t.pruefungen,
                    punkte: t.punkte,
                    uebungen: t.uebungen,
                    zuletzt: t.zuletzt,
                    koennen,
                    gewissheit,
                    knoten,
                    kaum,
                    wackelig,
                    sitzt,
                    belege_allein,
                    belege_gesamt,
                    top_hebel,
                },
            )
        })
        .collect();

    eintraege.sort_by(|(ha, a), (hb, b)| {
        b.top_hebel
            .cmp(&a.top_hebel)
            .then_with(|| hb.total_cmp(ha))
            .then_with(|| b.pruefungen.cmp(&a.pruefungen))
            .then_with(|| a.thema.cmp(&b.thema))
    });

    eintraege.into_iter().map(|(_, e)| e).collect()
}

/// Links exam topic frequencies from [`ausblick::lage`] with honest mastery
/// evidence from [`gehirn::lernstand`] for one subject.
///
/// Returns an empty list if the subject has no exam outlook yet.
pub fn ausblick_mit_luecken(
    vault: &Vault,
    fach_id: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<AusblickLuecke>> {
    let lage = ausblick::lage(vault, fach_id, jetzt.date_naive(), None)?;
    let Some(ausblick) = lage.ausblick else {
        return Ok(Vec::new());
    };
    let stand = gehirn::lernstand(vault, jetzt)?;
    Ok(ausblick_luecken_rechnen(&ausblick, &stand))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::altpruefung::{self, PruefungKurz};
    use crate::buehne::Bereich;
    use crate::frontmatter;
    use crate::gehirn::wirkt::WasWirkt;
    use crate::gehirn::ThemaWert;
    use crate::log;
    use crate::objekte::{self, Typ};
    use serde_json::json;
    use tempfile::TempDir;

    fn beispiel_aufgabe(nr: &str, punkte: f64) -> ImportAufgabe {
        ImportAufgabe {
            nr: nr.to_string(),
            titel: format!("Aufgabe {nr}"),
            punkte,
            thema: Some("Thema A".to_string()),
            pdf_seite: Some(1),
            text: Some(format!("Berechnen Sie Aufgabe {nr}.")),
        }
    }

    fn beispiel_entwurf(fach: Id, aufgespart: bool) -> ImportEntwurf {
        ImportEntwurf {
            fach: fach.to_string(),
            titel: "Pruefung WS 2025".to_string(),
            datum: Some(NaiveDate::from_ymd_opt(2025, 2, 14).unwrap()),
            pruefer: Some("Prof. Beispiel".to_string()),
            dauer_min: Some(90),
            hilfsmittel: vec!["Formelsammlung".to_string(), "Taschenrechner".to_string()],
            pdf_pfad: Some("alt_2025.pdf".to_string()),
            aufgespart,
            aufgaben: vec![
                ImportAufgabe {
                    nr: "1".to_string(),
                    titel: "Kinematik".to_string(),
                    punkte: 15.0,
                    thema: Some("Kinematik".to_string()),
                    pdf_seite: Some(1),
                    text: Some("Geheimer Aufgabentext 1".to_string()),
                },
                ImportAufgabe {
                    nr: "2a".to_string(),
                    titel: "Energieerhaltung".to_string(),
                    punkte: 25.0,
                    thema: Some("Energie".to_string()),
                    pdf_seite: Some(2),
                    text: Some("Geheimer Aufgabentext 2a".to_string()),
                },
            ],
        }
    }

    #[test]
    fn validierung_lehnt_ungueltige_entwuerfe_ab() {
        let fach = Id::new();
        assert!(entwurf_pruefen(&beispiel_entwurf(fach, false)).is_ok());

        // Empty title
        let mut e = beispiel_entwurf(fach, false);
        e.titel = "   ".to_string();
        assert!(entwurf_pruefen(&e).is_err());

        // Invalid subject ID
        let mut e = beispiel_entwurf(fach, false);
        e.fach = "keine-id".to_string();
        assert!(entwurf_pruefen(&e).is_err());

        // Duplicate task numbers
        let mut e = beispiel_entwurf(fach, false);
        e.aufgaben = vec![beispiel_aufgabe("1", 10.0), beispiel_aufgabe("1", 15.0)];
        assert!(entwurf_pruefen(&e).is_err());

        // Invalid points (zero, negative, NaN, inf)
        for punkte in [0.0, -5.0, f64::NAN, f64::INFINITY] {
            let mut e = beispiel_entwurf(fach, false);
            e.aufgaben[0].punkte = punkte;
            assert!(entwurf_pruefen(&e).is_err(), "punkte {punkte} must fail");
        }

        // Invalid duration / PDF page / empty tasks
        let mut e = beispiel_entwurf(fach, false);
        e.dauer_min = Some(0);
        assert!(entwurf_pruefen(&e).is_err());

        let mut e = beispiel_entwurf(fach, false);
        e.aufgaben[0].pdf_seite = Some(0);
        assert!(entwurf_pruefen(&e).is_err());

        let mut e = beispiel_entwurf(fach, false);
        e.aufgaben.clear();
        assert!(entwurf_pruefen(&e).is_err());

        // Path traversal, absolute paths, backslashes, non-PDF
        for bad in [
            "../geheim.pdf",
            "ordner/../geheim.pdf",
            "/etc/passwd.pdf",
            "ordner\\alt.pdf",
            "C:\\alt.pdf",
            "http://example.com/alt.pdf",
            ".pdf",
            "notiz.md",
            "   ",
            ".lern/geheim.pdf",
            "ordner/.hidden/alt.pdf",
            "klausur.original.pdf",
            "archiv/Klausur.ORIGINAL.PDF",
        ] {
            let mut e = beispiel_entwurf(fach, false);
            e.pdf_pfad = Some(bad.to_string());
            assert!(entwurf_pruefen(&e).is_err(), "pdf_pfad {bad:?} must fail");
        }

        // Valid relative subpath
        let mut e = beispiel_entwurf(fach, false);
        e.pdf_pfad = Some("archiv/alt_2025.pdf".to_string());
        assert!(entwurf_pruefen(&e).is_ok());
    }

    #[test]
    fn entwurf_fuer_vorschau_schuetzt_aufgesparte_aufgaben() {
        let fach = Id::new();

        let aufgespart = beispiel_entwurf(fach, true);
        let vorschau = entwurf_fuer_vorschau(&aufgespart);
        assert!(vorschau.aufgespart);
        assert_eq!(vorschau.datum, aufgespart.datum);
        assert_eq!(vorschau.pruefer, aufgespart.pruefer);
        assert_eq!(vorschau.dauer_min, aufgespart.dauer_min);
        assert_eq!(vorschau.aufgaben.len(), 2);
        for (orig, prev) in aufgespart.aufgaben.iter().zip(&vorschau.aufgaben) {
            assert_eq!(prev.nr, orig.nr);
            assert_eq!(prev.punkte, orig.punkte);
            assert_eq!(prev.thema, orig.thema);
            assert_eq!(prev.pdf_seite, orig.pdf_seite);
            assert_eq!(prev.text, None);
        }

        let offen = beispiel_entwurf(fach, false);
        let vorschau_offen = entwurf_fuer_vorschau(&offen);
        assert_eq!(vorschau_offen, offen);
        assert!(vorschau_offen.aufgaben.iter().all(|a| a.text.is_some()));
    }

    #[test]
    fn aufgesparte_vorschau_verraet_weder_titel_noch_text_und_pfad_lehnt_anker_ab() {
        let fach = Id::new();
        let aufgespart = beispiel_entwurf(fach, true);
        let vorschau = entwurf_fuer_vorschau(&aufgespart);
        for a in &vorschau.aufgaben {
            assert!(a.titel.is_empty(), "Aufgabentitel geleakt: {}", a.titel);
            assert_eq!(a.text, None);
        }

        for bad in ["alt#1.pdf", "archiv/alt?v=2.pdf"] {
            let mut e = beispiel_entwurf(fach, false);
            e.pdf_pfad = Some(bad.to_string());
            assert!(entwurf_pruefen(&e).is_err(), "{bad} muss abgelehnt werden");
        }
    }

    #[test]
    fn import_speichern_roundtrip_und_unberuehrt_schutz() {
        let tmp = TempDir::new().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Mechanik", None).unwrap();
        let fach_id = fach.id().unwrap();
        let fach_dir = fach.path.parent().unwrap();

        // 1. Open exam (aufgespart: false)
        let offen = beispiel_entwurf(fach_id, false);
        let erg_offen = import_speichern(&vault, &offen).unwrap();
        assert!(erg_offen.pfad.is_file());
        assert!(!erg_offen.pruefung.unberuehrt);
        assert_eq!(
            erg_offen.pruefung.hilfsmittel.as_deref(),
            Some("Formelsammlung, Taschenrechner")
        );
        assert_eq!(erg_offen.pruefung.link.as_deref(), Some("alt_2025.pdf"));
        assert_eq!(
            erg_offen.pruefung.teilaufgaben[1].link.as_deref(),
            Some("alt_2025.pdf#page=2")
        );

        // 2. Kept-back exam (aufgespart: true)
        let mut gesperrt = beispiel_entwurf(fach_id, true);
        gesperrt.titel = "Pruefung SS 2025".to_string();
        gesperrt.datum = Some(NaiveDate::from_ymd_opt(2025, 6, 20).unwrap());
        let erg_gesperrt = import_speichern(&vault, &gesperrt).unwrap();
        assert!(erg_gesperrt.pruefung.unberuehrt);

        // Both exams load cleanly through existing altpruefung::lade_fach
        let (geladen, kaputt) = altpruefung::lade_fach(fach_dir).unwrap();
        assert!(kaputt.is_empty(), "broken files: {kaputt:?}");
        assert_eq!(geladen.len(), 2);

        let p_offen = geladen.iter().find(|p| p.id == erg_offen.id).unwrap();
        let p_gesperrt = geladen.iter().find(|p| p.id == erg_gesperrt.id).unwrap();
        assert!(!p_offen.unberuehrt);
        assert!(p_gesperrt.unberuehrt);

        // Existing unberuehrt locks immediately apply
        let kurz_offen = PruefungKurz::from(p_offen);
        assert!(kurz_offen.teilaufgaben.is_some());
        assert_eq!(kurz_offen.link.as_deref(), Some("alt_2025.pdf"));

        let kurz_gesperrt = PruefungKurz::from(p_gesperrt);
        assert!(kurz_gesperrt.unberuehrt);
        assert!(kurz_gesperrt.teilaufgaben.is_none());
        assert!(kurz_gesperrt.link.is_none());
        assert!(kurz_gesperrt.quelle.is_none());

        // Kept-back exam is excluded from ausblick::belege and setze_ausschnitt
        let sichtbare: Vec<Id> = ausblick::belege(&geladen).map(|p| p.id).collect();
        assert_eq!(sichtbare, vec![erg_offen.id]);

        let rahmen = Bereich {
            x: 0.1,
            y: 0.1,
            b: 0.5,
            h: 0.3,
        };
        assert!(altpruefung::setze_ausschnitt(&erg_gesperrt.pfad, "1", 1, rahmen).is_err());

        // Returned ImportErgebnis for an aufgespart exam must not leak task details or links
        assert!(erg_gesperrt.pruefung.teilaufgaben.is_empty());
        assert!(erg_gesperrt.pruefung.link.is_none());
        assert!(erg_gesperrt.pruefung.quelle.is_none());

        // Importing an open exam for a PDF already belonging to a held-back exam must be rejected
        let mut reimport_offen = beispiel_entwurf(fach_id, false);
        reimport_offen.titel = "Offener Reimport".to_string();
        let err = import_speichern(&vault, &reimport_offen).unwrap_err();
        assert!(
            matches!(err, Error::Rejected(_)),
            "expected Rejected, got {err:?}"
        );
    }

    #[test]
    fn ausblick_luecken_rechnen_sortiert_top_hebel_zuerst() {
        let id_stark = Id::new();
        let id_schwach = Id::new();
        let id_selten = Id::new();

        let ausblick = Ausblick {
            unsicher: false,
            hinweis: "Aus 5 Prüfungen.".to_string(),
            pruefungen: 5,
            uebungen: 0,
            ohne_thema: 0,
            themen: vec![
                AusblickThema {
                    thema: id_stark.to_string(),
                    titel: "Starkes Thema".to_string(),
                    einordnung: Einordnung::Oft,
                    pruefungen: 5,
                    punkte: 80.0,
                    uebungen: 0,
                    zuletzt: None,
                    gewicht: 0.50,
                },
                AusblickThema {
                    thema: id_schwach.to_string(),
                    titel: "Schwaches Thema".to_string(),
                    einordnung: Einordnung::Oft,
                    pruefungen: 4,
                    punkte: 60.0,
                    uebungen: 0,
                    zuletzt: None,
                    gewicht: 0.45,
                },
                AusblickThema {
                    thema: id_selten.to_string(),
                    titel: "Seltenes Thema".to_string(),
                    einordnung: Einordnung::Selten,
                    pruefungen: 1,
                    punkte: 10.0,
                    uebungen: 0,
                    zuletzt: None,
                    gewicht: 0.05,
                },
            ],
        };

        let mut stand = Lernstand::default();
        stand.themen.insert(
            id_stark,
            ThemaStand {
                thema: id_stark,
                staerke: 0.85,
                vertrauen: 0.80,
                knoten: 4,
                kaum: 0,
                wackelig: 0,
                sitzt: 4,
                schwaechste: Vec::new(),
                anfang: ThemaWert::default(),
                durchgerechnet: ThemaWert::default(),
                wirkt: WasWirkt::default(),
                wiederholung: None,
            },
        );
        stand.themen.insert(
            id_schwach,
            ThemaStand {
                thema: id_schwach,
                staerke: 0.15,
                vertrauen: 0.40,
                knoten: 3,
                kaum: 2,
                wackelig: 1,
                sitzt: 0,
                schwaechste: Vec::new(),
                anfang: ThemaWert::default(),
                durchgerechnet: ThemaWert::default(),
                wirkt: WasWirkt::default(),
                wiederholung: None,
            },
        );

        let luecken = ausblick_luecken_rechnen(&ausblick, &stand);
        assert_eq!(luecken.len(), 3);

        // "oft gefragt + schwach" comes before "oft gefragt + stark" and carries top_hebel: true
        assert_eq!(luecken[0].thema, id_schwach.to_string());
        assert!(luecken[0].top_hebel);
        assert_eq!(luecken[0].koennen, Some(Koennen::Kaum));
        assert_eq!(luecken[0].knoten, 3);
        assert_eq!(luecken[0].kaum, 2);

        // "oft gefragt + stark" is NOT a top_hebel
        let stark = luecken
            .iter()
            .find(|l| l.thema == id_stark.to_string())
            .unwrap();
        assert!(!stark.top_hebel);
        assert_eq!(stark.koennen, Some(Koennen::Sitzt));

        // "selten" is NOT a top_hebel either
        let selten = luecken
            .iter()
            .find(|l| l.thema == id_selten.to_string())
            .unwrap();
        assert!(!selten.top_hebel);
        assert_eq!(selten.koennen, None);
        assert_eq!(selten.gewissheit, Gewissheit::Unbekannt);
    }

    #[test]
    fn ausblick_mit_luecken_vault_end_to_end() {
        let tmp = TempDir::new().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        let mut fach = objekte::create(&vault, Typ::Fach, "Thermodynamik", None).unwrap();
        fach.doc.set("prof", "Prof. Beispiel");
        fach.doc.set("datum", "2026-06-30");
        frontmatter::write(&fach.path, &fach.doc).unwrap();
        let fach_id = fach.id().unwrap();

        let t_stark = objekte::create(&vault, Typ::Thema, "Hauptsatz", Some(fach_id)).unwrap();
        let t_schwach = objekte::create(&vault, Typ::Thema, "Entropie", Some(fach_id)).unwrap();
        let id_stark = t_stark.id().unwrap();
        let id_schwach = t_schwach.id().unwrap();

        // Create one brain node per topic
        let mut k_stark =
            objekte::create(&vault, Typ::Knoten, "Erster Hauptsatz", Some(fach_id)).unwrap();
        k_stark
            .doc
            .set("themen", Value::Sequence(vec![id_stark.to_string().into()]));
        frontmatter::write(&k_stark.path, &k_stark.doc).unwrap();

        let mut k_schwach =
            objekte::create(&vault, Typ::Knoten, "Entropiebegriff", Some(fach_id)).unwrap();
        k_schwach.doc.set(
            "themen",
            Value::Sequence(vec![id_schwach.to_string().into()]),
        );
        frontmatter::write(&k_schwach.path, &k_schwach.doc).unwrap();

        // Record strong evidence over several days for k_stark so it reaches Koennen::Sitzt
        let k_stark_id = k_stark.id().unwrap().to_string();
        for tag in [
            "2026-01-10",
            "2026-01-12",
            "2026-01-14",
            "2026-01-16",
            "2026-01-18",
        ] {
            let mut ev = serde_json::Map::new();
            ev.insert("t".into(), json!(format!("{tag}T10:00:00+00:00")));
            ev.insert("art".into(), json!("belastungsprobe"));
            ev.insert("objekt".into(), json!(k_stark_id));
            ev.insert("bestanden".into(), json!(true));
            log::append(&vault.path("fortschritt"), "test", ev).unwrap();
        }

        // Import 4 past exams via import_speichern where both topics appear frequently
        for (idx, tag) in [
            (1, NaiveDate::from_ymd_opt(2025, 2, 1).unwrap()),
            (2, NaiveDate::from_ymd_opt(2025, 6, 1).unwrap()),
            (3, NaiveDate::from_ymd_opt(2025, 10, 1).unwrap()),
            (4, NaiveDate::from_ymd_opt(2026, 1, 1).unwrap()),
        ] {
            let entwurf = ImportEntwurf {
                fach: fach_id.to_string(),
                titel: format!("Pruefung {idx}"),
                datum: Some(tag),
                pruefer: Some("Prof. Beispiel".to_string()),
                dauer_min: Some(90),
                hilfsmittel: Vec::new(),
                pdf_pfad: Some(format!("thermo_{idx}.pdf")),
                aufgespart: false,
                aufgaben: vec![
                    ImportAufgabe {
                        nr: "1".to_string(),
                        titel: "Hauptsatz".to_string(),
                        punkte: 20.0,
                        thema: Some(id_stark.to_string()),
                        pdf_seite: Some(1),
                        text: None,
                    },
                    ImportAufgabe {
                        nr: "2".to_string(),
                        titel: "Entropie".to_string(),
                        punkte: 20.0,
                        thema: Some(id_schwach.to_string()),
                        pdf_seite: Some(2),
                        text: None,
                    },
                ],
            };
            import_speichern(&vault, &entwurf).unwrap();
        }

        let jetzt = DateTime::parse_from_rfc3339("2026-01-20T12:00:00+00:00").unwrap();
        let luecken = ausblick_mit_luecken(&vault, &fach_id.to_string(), jetzt).unwrap();
        assert_eq!(luecken.len(), 2);
        assert_eq!(luecken[0].thema, id_schwach.to_string());
        assert!(luecken[0].top_hebel);
        assert_eq!(luecken[0].koennen, Some(Koennen::Kaum));

        assert_eq!(luecken[1].thema, id_stark.to_string());
        assert!(!luecken[1].top_hebel);
        assert_eq!(luecken[1].koennen, Some(Koennen::Sitzt));
    }
}
