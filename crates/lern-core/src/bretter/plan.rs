//! The lesson on the whiteboard (0.7, K4): sources and style, the plan the tutor prepares from
//! them, always a new whiteboard on Go, and the steps one „Weiter“ at a time. Plan and position
//! live in the log of the board (`wb_plan`, `wb_schritt`, `wb_plan_ende`), never in a file; the
//! tutor only words what the code hands him. See `docs/format/whiteboard.md`, „Lektion“.

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::arten::Genauigkeit;
use super::block::{Block, BlockSchritt, Quelle, Stelle, Zeiger, ZeigerArt};
use super::protokoll::{self, WbLehre, WbPlanSchritt, THEMA_NEU};
use super::{abgelehnt, whiteboards, BrettKopf, MAX_TITEL};
use crate::buehne::{self, Markierung};
use crate::gefuehrt::inhalte::{anteil, woerter, MAX_KONTEXT_ZEICHEN, MIN_ANTEIL};
use crate::gefuehrt::TutorPlanStand;
use crate::learnharness::dateiname;
use crate::{dateien, pdftext, Id, Result, Vault};

/// How plain he speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "LektionSprache.ts", rename = "LektionSprache")
)]
pub enum Sprache {
    Einfach,
    Normal,
    Fachlich,
}

/// How close he stays to the script.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "LektionNaehe.ts", rename = "LektionNaehe")
)]
pub enum Naehe {
    /// „genau wie dort“
    Genau,
    /// „darüber hinaus“
    Darueber,
    /// „stark vereinfacht, als Übersicht“
    Uebersicht,
}

/// The page „Stil“ of the lesson window; goes into `wb_plan.stil` as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "LektionStil.ts", rename = "LektionStil")
)]
pub struct Stil {
    pub sprache: Sprache,
    pub naehe: Naehe,
    pub genauigkeit: Genauigkeit,
}

/// A file of the Cortex the window offers as a source.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionQuelle.ts"))]
pub struct LektionQuelle {
    /// The fixed ID of the file (`dateien`).
    pub datei: String,
    /// Relative to its Datei-Vault, with `/`.
    pub pfad: String,
    /// Ticked when the window opens: the file the lesson was started on.
    pub gewaehlt: bool,
    /// File kind (`skript`, `uebungsblatt`, `altpruefung`, …) from `dateien`, if classified.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub dateiart: Option<String>,
}

/// What the lesson window shows first (test point 1).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionAngebot.ts"))]
pub struct LektionAngebot {
    pub cortex: Option<String>,
    pub quellen: Vec<LektionQuelle>,
}

/// Pages „Quellen“ and „Stil“ of the window, as the learner left them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionWunsch.ts"))]
pub struct LektionWunsch {
    /// Where the new whiteboard goes; without, it has no Cortex.
    #[serde(default)]
    pub cortex: Option<String>,
    /// Fixed IDs of the chosen files.
    #[serde(default)]
    pub quellen: Vec<String>,
    /// „Was daraus?“ in his words, one line: „Kapitel 2, Gaußsches Gesetz“.
    pub was: String,
    pub stil: Stil,
    /// The chapters or pages ticked under a PDF (#1337): of that file only these pages go to the
    /// tutor, the words of `was` no longer pick them.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<LektionBereich>>", optional))]
    pub bereiche: Vec<LektionBereich>,
}

/// Pages `von` to `bis` of a chosen file, the PDF's own numbers from 1.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionBereich.ts"))]
pub struct LektionBereich {
    /// The fixed ID of the file, as in `quellen`.
    pub datei: String,
    pub von: u32,
    pub bis: u32,
}

/// The outline of a PDF (#1337, QE1), for ticking chapters on „Seiten“ of the lesson window.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionGliederung.ts"))]
pub struct LektionGliederung {
    /// The PDF as `pdf_lesen` takes it, for the page preview.
    pub quelle: String,
    /// Pages of the PDF, for „Seiten von … bis …“.
    pub seiten: u32,
    /// Empty if neither bookmarks nor a table of contents were found.
    pub kapitel: Vec<LektionKapitel>,
    pub herkunft: GliederungHerkunft,
}

/// Where the chapters came from, for the line above them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GliederungHerkunft.ts"))]
pub enum GliederungHerkunft {
    Lesezeichen,
    Inhaltsverzeichnis,
    /// Read by the model from the first pages, on a click (QE2).
    Modell,
    Keine,
}

/// One chapter: from its page to the page before the next one of its level or above.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionKapitel.ts"))]
pub struct LektionKapitel {
    pub titel: String,
    /// 1 for a chapter, 2 for its sections, …
    pub ebene: u32,
    pub von: u32,
    pub bis: u32,
}

/// The outline of the chosen file `id` (#1337): `None` if it is no PDF here or lopdf cannot open
/// it. A folder kept from the tutor or an exam kept back shows nothing. Captured once (QE1):
/// bookmarks, else the table of contents, kept in the vault until the PDF changes its size.
pub fn pdf_gliederung(vault: &Vault, id: &str) -> Result<Option<LektionGliederung>> {
    let Some((pfad, ort)) = pdf_ort(vault, id)? else {
        return Ok(None);
    };
    if let Some(g) = gliederung::gespeichert(vault, id, &pfad, &ort) {
        // Kept back since it was captured: refused, as below.
        pdftext::nicht_verdeckt(vault, &pfad)?;
        return Ok(Some(g));
    }
    let Some((seiten, marken)) = pdftext::lesezeichen(vault, &pfad)? else {
        return Ok(None);
    };
    let (herkunft, marken) = if marken.is_empty() {
        let m = gliederung::aus_text(vault, &pfad, seiten)?;
        let h = if m.is_empty() {
            GliederungHerkunft::Keine
        } else {
            GliederungHerkunft::Inhaltsverzeichnis
        };
        (h, m)
    } else {
        let m = gliederung::ergaenze_nummern(vault, &pfad, marken)?;
        (GliederungHerkunft::Lesezeichen, m)
    };
    let g = LektionGliederung {
        quelle: pfad,
        seiten,
        kapitel: gliederung::kapitel_aus(&marken, seiten),
        herkunft,
    };
    // Nothing found is not kept: the app's text may come later and find the contents then.
    if !g.kapitel.is_empty() {
        // A vault that cannot be written only costs capturing again next time.
        let _ = gliederung::speichern(vault, id, &ort, &g);
    }
    Ok(Some(g))
}

/// Fast path for sheet previews: resolves the tutor-readable PDF path and enforces
/// held-back exam protection without parsing bookmarks or extracting page text with lopdf.
pub fn pdf_quelle(vault: &Vault, id: &str) -> Result<Option<String>> {
    let Some((pfad, _ort)) = pdf_ort(vault, id)? else {
        return Ok(None);
    };
    pdftext::nicht_verdeckt(vault, &pfad)?;
    Ok(Some(pfad))
}

/// The chosen file `id` as a PDF the tutor may read: its path in the Datei-Vault and where it
/// lies. `None` if it is no PDF here or the folder is kept from the tutor.
pub(super) fn pdf_ort(vault: &Vault, id: &str) -> Result<Option<(String, std::path::PathBuf)>> {
    let Some((pfad, ort)) = datei_von(vault, id)? else {
        return Ok(None);
    };
    let darf = dateien::tutor_darf(vault)?;
    if !pfad.to_lowercase().ends_with(".pdf")
        || !darf(&ort.canonicalize().unwrap_or_else(|_| ort.clone()))
    {
        return Ok(None);
    }
    Ok(Some((pfad, ort)))
}

/// The plan the tutor prepared: the name of the whiteboard and the big and small dots.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionPlan.ts"))]
pub struct LektionPlan {
    pub titel: String,
    pub schritte: Vec<WbPlanSchritt>,
    /// The questions at the start (0.7, K7b), asked in the window before Go.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<EinstiegFrage>>", optional))]
    pub fragen: Vec<EinstiegFrage>,
    /// The topic the tutor picked while preparing an exercise (0.8, F2): an ID of the Cortex's
    /// topic list or `neu`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub thema: Option<String>,
    /// The tutor's lesson sketch (LK1): what he wants to teach and how, six lines before the plan.
    /// Optional: a plan without it runs as before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub skizze: Option<Lehrskizze>,
    /// The whole solution of an exercise, prepared covered (LZ1); laid on the sheet at Go.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(type = "unknown", optional))]
    pub loesung: Option<super::uebung::loesung::Vorlage>,
}

/// The roles a step of the plan may carry (LK1): the arc of a lesson.
pub const ROLLEN: [&str; 7] = [
    "einstieg",
    "bild",
    "kern",
    "beispiel",
    "selbst",
    "probe",
    // KW5: a chapter of a lesson on several chapters; its parts are its sections.
    super::spalten::KAPITEL,
];

/// Longest line of the sketch, in characters.
pub const MAX_SKIZZE_ZEILE: usize = 160;

/// The lesson sketch (LK1): goal, start, hurdle, picture, example and test of a lesson, as the
/// tutor wrote them before the plan, and the role of each step (`""`: none). Read, kept in the log
/// (`wb_skizze`) and handed on by the program; the model only words it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Lehrskizze.ts"))]
pub struct Lehrskizze {
    /// What he can do at the end: compute, justify, recognise.
    pub ziel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub start: Option<String>,
    /// The one place where people fail here, the wrong picture.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub huerde: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub bild: Option<String>,
    /// `<shown example> | <variant he does himself>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub beispiel: Option<String>,
    /// The task at the end that tests the goal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub probe: Option<String>,
    /// FL7a (#2119): one-sentence Feynman explanation task announced before tile 1 and taken up again at the end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub erklaer_auftrag: Option<String>,
    /// The role of each step of the plan, one entry per step, `""` for none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub rollen: Vec<String>,
}

/// A question at the start (0.7, K7b; Decided 16. 11.: multiple choice only, „Überspringen“
/// possible): planned with the lesson, about one of its steps, asked in the window before Go.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinstiegFrage.ts"))]
pub struct EinstiegFrage {
    /// The step it asks about, from 0.
    pub schritt: usize,
    pub text: String,
    pub optionen: Vec<String>,
    /// The right one in `optionen`, from 0.
    pub richtig: usize,
    /// His answer, set by the window; none on all of them is „Überspringen“.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub gewaehlt: Option<usize>,
    /// „Weiß ich nicht mehr“, set by the window: an answer too, logged as asked without one.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub weiss_nicht: bool,
    /// Marked „War geraten / Unsicher“ after picking the right option: must not count as `sitzt` (#1930).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub geraten: bool,
}

/// What preparing reads before the tutor plans: his order, and one line per source for the
/// progress in the window.
#[derive(Debug, Clone, PartialEq)]
pub struct Vorbereitung {
    pub auftrag: String,
    pub gelesen: Vec<String>,
    /// The ID the sections of a lesson are built under (`wb_abschnitt`, `wb_probe_bitte`), named
    /// in the order; the caller reads their state with it (`erklaer::stand`). An exercise builds
    /// none.
    pub plan: Option<String>,
    /// Vision image attachments loaded from image sources (`.png`/`.jpg`/`.webp`), scaled to at
    /// most 1568 px, ready to be sent alongside `auftrag` (#2013).
    pub bilder: Vec<crate::korrektur::Foto>,
    /// The Cortex resolved from the wish or its selected source / sheet.
    pub cortex: Option<String>,
}

/// A dot of the bar: a step (big) or a part of one (small).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PlanPunkt.ts"))]
pub struct PlanPunkt {
    pub titel: String,
    pub stand: TutorPlanStand,
    /// The parts of a step; empty for a part.
    pub teile: Vec<PlanPunkt>,
    /// Of a step: the tiles laid on the board while it ran, so a click on it in the bar shows
    /// them again (issue 1173). Empty for a part and a step not begun.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub kacheln: Vec<String>,
    /// KW1: of a step of a lesson, its place on the way of big tiles; none for a part, a free
    /// plan and an exercise.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub weg: Option<WegPunkt>,
}

pub use weg::{
    freigehalten, freigehalten_mit_buchstaben, matrix_layout, matrix_pixel, plan_kachel_pixel,
    WegPunkt, WegZustand,
};
pub use zwischen::Zwischenschritt;

/// The plan running on a whiteboard and how far it is, computed from its log.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PlanStand.ts"))]
pub struct PlanStand {
    pub plan: String,
    /// `frei`, `lektion` or `uebung`.
    pub ablauf: String,
    pub schritte: Vec<PlanPunkt>,
    /// `wb_plan_ende` was written: every dot is done.
    pub fertig: bool,
    /// Of an exercise: „ich rechne selbst“ (else „nur zeigen“), newest of `wb_plan` and `wb_selbst`.
    pub selbst: bool,
    /// LK3: the goal of the lesson's sketch, for the app.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ziel: Option<String>,
    /// LK3: how the probe went (`allein`, `mit_hilfe`, `offen`), computed from the log; none until
    /// the probe was asked.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ziel_stand: Option<String>,
    /// FL7a (#2119): the Feynman explanation task announced before tile 1 and revisited at the end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub erklaer_auftrag: Option<String>,
    /// KW3: the ID the sections this lesson plays were built under (newest `wb_abspiel`), so a
    /// lesson taken up again, days later too, plays them without the model.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abschnitte: Option<String>,
    /// KW3: from this step on (from 0) the sections no longer play („Rest neu bauen“).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abspiel_bis: Option<usize>,
    /// KW7b: of an exercise, the theory of the part he is at as a small way (`uebung::theorie_weg`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<PlanPunkt>>", optional))]
    pub theorie: Vec<PlanPunkt>,
    /// LK5: steps the tutor put between two steps of a lesson, in the order he put them in.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<Zwischenschritt>>", optional))]
    pub zwischen: Vec<Zwischenschritt>,
    /// FL2 (#2123): backward-fading stage applied to the exercise sheet at Go, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ausblend_stufe: Option<crate::gehirn::AusblendStufe>,
    /// Where the learner writes his solution in an exercise (`app` or `papier`; 0.9, WBB1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub schreibort: Option<super::uebung::Schreibort>,
}

/// A new lesson's whiteboard and the ID of its plan.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "LektionBegonnen.ts", rename = "LektionBegonnen")
)]
pub struct Begonnen {
    pub kopf: BrettKopf,
    pub plan: String,
}

fn dateien_mit_cortex(
    vault: &Vault,
) -> Result<Vec<(dateien::Datei, Option<String>, std::path::PathBuf)>> {
    let mut alle = Vec::new();
    for dv in dateien::vaults(vault)? {
        let Some(wurzel) = dv.pfad else {
            continue;
        };
        let cortexe = dateien::cortexe(vault, dv.id)?;
        for d in dateien::dateien(vault, dv.id)? {
            let c = dateien::cortex_von(&cortexe, &d);
            let ort = std::path::Path::new(&wurzel).join(&d.pfad);
            alle.push((d, c, ort));
        }
    }
    Ok(alle)
}

fn cortex_fuer_wunsch(vault: &Vault, w: &LektionWunsch) -> Result<Option<String>> {
    if !w.quellen.is_empty() {
        let alle = dateien_mit_cortex(vault)?;
        // Selection order decides which source supplies the subject when files span subjects.
        let quelle = w.quellen.iter().find_map(|id| {
            alle.iter()
                .find(|(d, _, _)| d.da && d.kennung.to_string() == *id)
                .and_then(|(_, c, _)| c.clone())
        });
        if quelle.is_some() {
            return Ok(quelle);
        }
    }
    Ok(w.cortex.clone())
}

fn cortex_normalisiert(name: &str) -> String {
    let klein = name.trim().to_lowercase();
    let ohne_nr = klein.trim_start_matches(|c: char| c.is_ascii_digit());
    let rest = if ohne_nr.len() < klein.len() {
        let trimmed =
            ohne_nr.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '.' | '_' | '-'));
        if trimmed.len() < ohne_nr.len() && !trimmed.is_empty() {
            trimmed
        } else {
            &klein
        }
    } else {
        &klein
    };
    rest.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn cortex_passt(gewuenscht: &str, gefunden: &str) -> bool {
    let g = gewuenscht.trim();
    let f = gefunden.trim();
    if g.is_empty() || f.is_empty() {
        return false;
    }
    g.eq_ignore_ascii_case(f) || cortex_normalisiert(g) == cortex_normalisiert(f)
}

/// The window on a file of a Cortex (`datei`) or on a Cortex: its PDFs and notes, the file
/// itself ticked. Neither gives an empty offer; the window's search list fills it then.
pub fn angebot(vault: &Vault, datei: Option<&str>, cortex: Option<&str>) -> Result<LektionAngebot> {
    let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(vault)?;
    let darf = dateien::tutor_darf(vault)?;
    let erlaubt = |pfad: &str, ort: &std::path::Path| -> bool {
        let echt = ort.canonicalize().unwrap_or_else(|_| ort.to_path_buf());
        darf(ort)
            && darf(&echt)
            && !crate::steuerung::pdf_verdeckt(&verdeckt, pfad)
            && !echt
                .file_name()
                .is_some_and(|n| crate::steuerung::pdf_verdeckt(&verdeckt, &n.to_string_lossy()))
    };
    let alle: Vec<_> = dateien_mit_cortex(vault)?
        .into_iter()
        .filter(|(d, _, ort)| erlaubt(&d.pfad, ort))
        .collect();
    let mut gestartet =
        datei.and_then(|id| alle.iter().find(|(d, _, _)| d.kennung.to_string() == id));
    let mut vault_pdf: Option<String> = None;
    // Mirror `datei_von`: a non-hidden PDF from `quellen/dateien/` or a Datei-Vault can also be pre-selected.
    if gestartet.is_none() {
        if let Some(id) = datei.filter(|id| id.to_lowercase().ends_with(".pdf")) {
            if let Ok(Some(f)) = crate::pdf::fund(vault, id) {
                if erlaubt(&f.quelle, &f.pfad) {
                    let fund_echt = f.pfad.canonicalize().unwrap_or_else(|_| f.pfad.clone());
                    if let Some(vorhanden) = alle.iter().find(|(d, _, ort)| {
                        d.da && ort.canonicalize().unwrap_or_else(|_| ort.clone()) == fund_echt
                    }) {
                        // A plain filename fallback must never hijack a requested Cortex with another Cortex's file.
                        let fremder_cortex = !id.contains('/')
                            && cortex.is_some_and(|gewuenscht| {
                                vorhanden
                                    .1
                                    .as_deref()
                                    .is_some_and(|gefunden| !cortex_passt(gewuenscht, gefunden))
                            });
                        if !fremder_cortex {
                            gestartet = Some(vorhanden);
                        }
                    } else {
                        vault_pdf = Some(f.quelle);
                    }
                }
            }
        }
    }
    let cortex = gestartet
        .and_then(|(_, c, _)| c.clone())
        .or_else(|| cortex.map(str::to_string));
    let mut quellen: Vec<LektionQuelle> = alle
        .iter()
        .filter(|(d, c, _)| {
            gestartet.is_some_and(|(g, _, _)| g.kennung == d.kennung)
                || (d.da && cortex.is_some() && *c == cortex && lesbar(&d.pfad))
        })
        .map(|(d, _, _)| LektionQuelle {
            datei: d.kennung.to_string(),
            pfad: d.pfad.clone(),
            gewaehlt: gestartet.is_some_and(|(g, _, _)| g.kennung == d.kennung),
            dateiart: d.art.clone(),
        })
        .collect();
    if let Some(quelle) = vault_pdf {
        quellen.insert(
            0,
            LektionQuelle {
                datei: quelle.clone(),
                pfad: quelle,
                gewaehlt: true,
                dateiart: None,
            },
        );
    }
    Ok(LektionAngebot { cortex, quellen })
}

/// Most sources a lesson started in the chat names.
const MAX_IM_CHAT: usize = 5;

/// Tutor-readable files in `vault` (optionally limited to `cortex`), excluding held-back exams.
fn chat_dateien(
    vault: &Vault,
    cortex: Option<&str>,
) -> Result<Vec<(dateien::Datei, std::path::PathBuf)>> {
    let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(vault)?;
    let darf = dateien::tutor_darf(vault)?;
    let mut out = Vec::new();
    for dv in dateien::vaults(vault)? {
        let Some(wurzel) = dv.pfad else {
            continue;
        };
        let lesen = dateien::lesen_erlaubt(vault, dv.id)?;
        for d in dateien::dateien(vault, dv.id)? {
            let ordner = d.pfad.rsplit_once('/').map_or("", |(o, _)| o);
            let ort = std::path::Path::new(&wurzel).join(&d.pfad);
            if d.da
                && lesbar(&d.pfad)
                && !crate::steuerung::pdf_verdeckt(&verdeckt, &d.pfad)
                && cortex.is_none_or(|c| d.pfad.starts_with(&format!("{c}/")))
                && lesen(ordner)
                && darf(&ort.canonicalize().unwrap_or_else(|_| ort.clone()))
            {
                out.push((d, ort));
            }
        }
    }
    Ok(out)
}

fn als_lektion_quelle(d: dateien::Datei) -> LektionQuelle {
    LektionQuelle {
        datei: d.kennung.to_string(),
        pfad: d.pfad,
        gewaehlt: true,
        dateiart: d.art,
    }
}

/// The sources of a lesson started in the chat (Z2b-K, Z-E1): the PDFs and notes of the Cortex
/// whose name or one page has half the words of `was`, those with it in the name first, then by
/// their best page, at most [`MAX_IM_CHAT`]; without `cortex` only in the Cortex of the best one.
/// Nothing kept from the tutor. Computed, so the tutor names what lies there instead of guessing.
/// By page, not the whole text: in a long script every word of a topic stands somewhere
/// (Vorab-Prüfung #677, S1).
pub fn quellen_im_chat(
    vault: &Vault,
    cortex: Option<&str>,
    was: &str,
) -> Result<Vec<LektionQuelle>> {
    let gesucht = woerter(was);
    let mut funde = Vec::new();
    for (d, ort) in chat_dateien(vault, cortex)? {
        let seiten = if d.pfad.to_lowercase().ends_with(".pdf") {
            // An exam kept back refuses its text (`pdftext`): not offered at all.
            match pdftext::aktuell(vault, &d.pfad) {
                Err(_) => continue,
                Ok(s) => s.unwrap_or_default().into_iter().map(|s| s.text).collect(),
            }
        } else if ist_bild_quelle(&d.pfad) {
            Vec::new()
        } else {
            // shortcut: a note counts as one page; split it by headings if long notes win.
            vec![std::fs::read_to_string(&ort).unwrap_or_default()]
        };
        let name = anteil(&gesucht, &d.pfad) >= MIN_ANTEIL;
        let seite = seiten
            .iter()
            .map(|t| anteil(&gesucht, t))
            .fold(0.0, f64::max);
        if name || seite >= MIN_ANTEIL {
            funde.push((name, seite, d));
        }
    }
    funde.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.total_cmp(&a.1)));
    let beste = funde.first().map(|(_, _, d)| d.kennung.to_string());
    let im = match cortex {
        Some(c) => Some(c.to_string()),
        None => angebot(vault, beste.as_deref(), None)?.cortex,
    };
    Ok(funde
        .into_iter()
        .filter(|(_, _, d)| {
            im.as_ref()
                .is_none_or(|c| d.pfad.starts_with(&format!("{c}/")))
        })
        .take(MAX_IM_CHAT)
        .map(|(_, _, d)| als_lektion_quelle(d))
        .collect())
}

/// A path ready to compare: folded, with `/` even where it was typed the Windows way.
pub(super) fn pfad_gefaltet(pfad: &str) -> String {
    dateien::gefaltet(&pfad.replace('\\', "/"))
}

/// Matches one chosen path, file ID or exact file name against `kandidaten`.
fn finde_quelle<'a>(kandidaten: &'a [LektionQuelle], wahl: &str) -> Option<&'a LektionQuelle> {
    let roh = wahl
        .trim()
        .trim_matches(|c| matches!(c, '`' | '"' | '\'' | '„' | '“'));
    let gesucht = pfad_gefaltet(roh);
    if gesucht.is_empty() {
        return None;
    }
    kandidaten
        .iter()
        .find(|q| q.datei == roh || pfad_gefaltet(&q.pfad) == gesucht)
        .or_else(|| {
            kandidaten
                .iter()
                .find(|q| dateien::gefaltet(&dateiname(&q.pfad)) == gesucht)
        })
}

/// He chose „mit diesen Quellen“ (`seite` `start`) or „anpassen“ (`quellen`) for a lesson asked
/// for in the chat: a line `wb_lektion_start` with the sources [`quellen_im_chat`] finds (or only
/// those named in `auswahl`, Z4-K, Z-E1), `was` and their Cortex, from which the app opens the
/// lesson window. „frei ohne Quellen“ needs none.
pub fn im_chat(
    vault: &Vault,
    cortex: Option<&str>,
    was: &str,
    seite: &str,
    auswahl: Option<&[String]>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<LektionQuelle>> {
    let gefunden = quellen_im_chat(vault, cortex, was)?;
    let quellen = match auswahl {
        None => gefunden,
        Some([]) => Vec::new(),
        Some(liste) => {
            let mut gewaehlt: Vec<LektionQuelle> = Vec::new();
            let mut alle_cache: Option<Vec<LektionQuelle>> = None;
            for w in liste {
                let treffer = match finde_quelle(&gefunden, w) {
                    Some(q) => Some(q.clone()),
                    None => {
                        let alle = match alle_cache.as_ref() {
                            Some(v) => v,
                            None => alle_cache.insert(
                                chat_dateien(vault, cortex)?
                                    .into_iter()
                                    .map(|(d, _)| als_lektion_quelle(d))
                                    .collect(),
                            ),
                        };
                        finde_quelle(alle, w).cloned()
                    }
                };
                let Some(q) = treffer else {
                    return Err(abgelehnt(format!(
                        "Quelle „{w}“ nicht gefunden. Nenn den Pfad oder die Kennung aus der Suche."
                    )));
                };
                if !gewaehlt.iter().any(|x| x.datei == q.datei) {
                    gewaehlt.push(q);
                }
            }
            gewaehlt
        }
    };
    let dateien: Vec<&str> = quellen.iter().map(|q| q.datei.as_str()).collect();
    // „anpassen“ asks for another lesson; only the same one again is refused (#2713).
    if seite == "start" {
        super::vorbereitung::schon_vorbereitet(
            vault,
            super::vorbereitung::Was::Lektion,
            |w| {
                let text = |k: &str| w.get(k).and_then(Value::as_str).unwrap_or_default();
                text("was").trim().to_lowercase() == was.trim().to_lowercase()
                    && w.get("quellen").and_then(Value::as_array).is_some_and(|l| {
                        l.len() == dateien.len()
                            && l.iter()
                                .all(|x| x.as_str().is_some_and(|x| dateien.contains(&x)))
                    })
            },
            jetzt,
        )?;
    }
    let mut e = json!({"art": "wb_lektion_start", "dateien": dateien, "was": was.trim(),
        "seite": seite});
    let erste = quellen.first().map(|q| q.datei.as_str());
    if let Some(c) = angebot(vault, erste, cortex)?.cortex {
        e["cortex"] = c.into();
    }
    protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(quellen)
}

/// A lesson started in the chat, for the app to open its window (Z2b-K, Z-E1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionImChat.ts"))]
pub struct LektionImChat {
    /// Fixed IDs of the sources found; may be empty.
    pub dateien: Vec<String>,
    /// The topic from his sentence.
    pub was: String,
    /// `start` („mit diesen Quellen“) or `quellen` („anpassen“).
    pub seite: String,
    pub cortex: Option<String>,
    /// When the line was written: the app and the shell tell two equal requests apart by it
    /// (Vorab-Prüfung #677, M1).
    pub t: String,
}

/// The lesson the app is to open from the chat: the last `wb_lektion_start` with no lesson
/// begun after it (`wb_plan` with `ablauf: lektion`), else `None`.
pub fn lektion_im_chat(vault: &Vault) -> Result<Option<LektionImChat>> {
    for e in protokoll::lesen(vault, None)?.into_iter().rev() {
        match e.get("art").and_then(Value::as_str) {
            Some("wb_plan") if e.get("ablauf") == Some(&json!("lektion")) => return Ok(None),
            Some("wb_lektion_start") => {
                let lies = |k: &str| e.get(k).cloned().unwrap_or(Value::Null);
                return Ok(Some(LektionImChat {
                    dateien: serde_json::from_value(lies("dateien")).unwrap_or_default(),
                    was: lies("was").as_str().unwrap_or_default().to_string(),
                    seite: lies("seite").as_str().unwrap_or_default().to_string(),
                    cortex: lies("cortex").as_str().map(str::to_string),
                    t: lies("t").as_str().unwrap_or_default().to_string(),
                }));
            }
            _ => {}
        }
    }
    Ok(None)
}

/// Maximum encoded image payload sent to the model as a Vision attachment (providers allow ~5 MB).
const MAX_VISION_BYTES: usize = 4 * 1024 * 1024;

/// True when `pfad` has an image extension supported as a Vision source (`.png`, `.jpg`, `.jpeg`, `.webp`).
pub fn ist_bild_quelle(pfad: &str) -> bool {
    let p = pfad.to_lowercase();
    p.ends_with(".png") || p.ends_with(".jpg") || p.ends_with(".jpeg") || p.ends_with(".webp")
}

pub(super) fn lesbar(pfad: &str) -> bool {
    let p = pfad.to_lowercase();
    p.ends_with(".pdf") || p.ends_with(".md") || ist_bild_quelle(&p)
}

/// Standard Base64 encoder (RFC 4648) so `lern-core` needs no extra dependency.
fn base64_schreiben(daten: &[u8]) -> String {
    const TAB: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(daten.len().div_ceil(3) * 4);
    for chunk in daten.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(chunk.get(1).copied().unwrap_or(0));
        let b2 = u32::from(chunk.get(2).copied().unwrap_or(0));
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TAB[((n >> 18) & 63) as usize] as char);
        out.push(TAB[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TAB[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TAB[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Reads an image file from disk, verifies its header, downscales PNG/JPEG to at most 1568 px
/// (`blick::MAX_KANTE`) when needed, and returns a Vision-ready [`crate::korrektur::Foto`] (#2013).
pub fn foto_aus_datei(
    pfad: &std::path::Path,
) -> std::result::Result<crate::korrektur::Foto, String> {
    use crate::feedback::Bildart;

    let (art, bytes) = crate::feedback::lies_bilddatei(pfad)?;
    let (medientyp, fertig) = match art {
        Bildart::Png | Bildart::Jpg => {
            let img =
                image::load_from_memory(&bytes).map_err(|_| "Bild ist beschädigt".to_string())?;
            let lang = img.width().max(img.height());
            if lang > crate::handschrift::MAX_KANTE || bytes.len() > MAX_VISION_BYTES {
                let skaliert =
                    crate::blick::skalieren(img.to_rgb8(), crate::handschrift::MAX_KANTE);
                if art == Bildart::Png {
                    let png = crate::blick::als_png(&skaliert).map_err(|e| e.to_string())?;
                    if png.len() <= MAX_VISION_BYTES {
                        ("image/png", png)
                    } else {
                        let jpg =
                            crate::blick::als_jpeg(&skaliert, 85).map_err(|e| e.to_string())?;
                        ("image/jpeg", jpg)
                    }
                } else {
                    let jpg = crate::blick::als_jpeg(&skaliert, 85).map_err(|e| e.to_string())?;
                    ("image/jpeg", jpg)
                }
            } else {
                (art.mime(), bytes)
            }
        }
        // shortcut: WebP is passed through without decoding/downscaling (up to 4 MB);
        // enable `image`'s `webp` feature if large WebP sources need server-side resizing.
        Bildart::Webp => {
            if bytes.len() > MAX_VISION_BYTES {
                return Err(format!(
                    "WebP-Bild ist zu groß ({} KB, höchstens {} KB)",
                    bytes.len() / 1024,
                    MAX_VISION_BYTES / 1024
                ));
            }
            (art.mime(), bytes)
        }
    };
    if fertig.len() > MAX_VISION_BYTES {
        return Err(format!(
            "Bild bleibt nach Skalierung zu groß ({} KB, höchstens {} KB)",
            fertig.len() / 1024,
            MAX_VISION_BYTES / 1024
        ));
    }
    Ok(crate::korrektur::Foto {
        medientyp: medientyp.to_string(),
        daten: base64_schreiben(&fertig),
    })
}

/// Reads the chosen sources for the tutor: explicit PDF pages in order, otherwise the pages
/// matching `was` best (half its words, as `finde`) or note text within [`MAX_KONTEXT_ZEICHEN`].
/// A folder kept from the tutor stays closed. Checks the wish first, so a bad
/// one costs no call. Each source's line goes to `melde` and into the log (`wb_quelle_gelesen`)
/// the moment it is read, so the window shows it while the tutor plans (K4b).
pub fn vorbereiten(
    vault: &Vault,
    w: &LektionWunsch,
    jetzt: DateTime<FixedOffset>,
    mut melde: impl FnMut(&str),
) -> Result<Vorbereitung> {
    let probe = LektionPlan {
        titel: "Probe".into(),
        schritte: vec![WbPlanSchritt {
            titel: "Probe".into(),
            teile: Vec::new(),
            merkmal: None,
            falle: None,
            feynman: Vec::new(),
        }],
        fragen: Vec::new(),
        thema: None,
        skizze: None,
        loesung: None,
    };
    pruefe(&probe, &quellen_von(w), Some(&w.stil)).map_err(abgelehnt)?;
    let budget = MAX_KONTEXT_ZEICHEN / w.quellen.len().max(1);
    let cortex = cortex_fuer_wunsch(vault, w)?;
    let mut text = String::new();
    let mut gelesen = Vec::new();
    let mut bilder = Vec::new();
    let darf = dateien::tutor_darf(vault)?;
    for id in &w.quellen {
        let zeile = 'quelle: {
            let Some((pfad, ort)) = datei_von(vault, id)? else {
                break 'quelle format!("{id}: nicht auf diesem Gerät");
            };
            let name = dateiname(&pfad);
            if !darf(&ort.canonicalize().unwrap_or_else(|_| ort.clone())) {
                break 'quelle format!("{name}: für den Tutor gesperrt");
            }
            if ist_bild_quelle(&pfad) {
                let foto = foto_aus_datei(&ort).map_err(|f| {
                    abgelehnt(format!("Bild „{name}“ konnte nicht geladen werden: {f}"))
                })?;
                bilder.push(foto);
                text.push_str(&format!(
                    "\n## {pfad}\n[Bild-Quelle: als Bildanhang beigefügt — lies den Inhalt direkt aus dem angehängten Bild, nicht über `datei_lesen`.]\n"
                ));
                break 'quelle format!("{name} gelesen");
            }
            if !pfad.to_lowercase().ends_with(".pdf") {
                let Ok(inhalt) = std::fs::read_to_string(&ort) else {
                    return Err(abgelehnt(format!(
                        "„{name}“ konnte nicht als Text gelesen werden."
                    )));
                };
                let stueck: String = inhalt.chars().take(budget).collect();
                text.push_str(&format!("\n## {pfad}\n{stueck}\n"));
                break 'quelle format!("{name} gelesen");
            }
            // #1337: ticked chapters or pages of this file, the PDF's own numbers.
            let bereiche = bereiche_von(w, id);
            let kapitel = seiten::kapitel(&w.was);
            let bereich_im_wunsch = seiten::bereich(&w.was).is_some();
            // The cache keeps the printed page labels. Reading an uncached PDF with a typed range
            // or chapter first reads its headings and printed numbers so they can be resolved.
            let lese_bereiche = if bereiche.is_empty() && (kapitel.is_some() || bereich_im_wunsch) {
                &[(1, u32::MAX)][..]
            } else {
                &bereiche
            };
            // shortcut: the quelle of a PDF in a Datei-Vault is its path there; a file of the same
            // path in an earlier PDF folder would win. Upgrade if two folders ever share paths.
            let gelesen_jetzt = match pdftext::aktuell(vault, &pfad)? {
                Some(s) => Some(s),
                None if !lese_bereiche.is_empty() => {
                    pdftext::seiten_jetzt(vault, &pfad, lese_bereiche)?
                }
                None => None,
            };
            let kein_text = || {
                abgelehnt(format!(
                    "Ich konnte auf den gewählten Seiten von „{name}“ keinen Text lesen. Wähle andere Seiten."
                ))
            };
            let Some(seiten) = gelesen_jetzt else {
                if !bereiche.is_empty() || bereich_im_wunsch {
                    return Err(kein_text());
                }
                text.push_str(&format!(
                    "\n## {pfad}\nDer Text ist noch nicht gelesen; plane aus dem Thema.\n"
                ));
                break 'quelle format!("{name}: Text noch nicht gelesen");
            };
            // LZ1: a range in the wish wins, else the words, else from the start (`seiten`).
            let (labels, letzte) = pdftext::lesen(vault, &pfad)?
                .map_or_else(|| (Vec::new(), 0), |(k, _)| (k.labels, k.seiten));
            // `auswahl`: the pages he chose, to name those without text; none for a word search.
            let (wahl, auswahl) = if !bereiche.is_empty() {
                (
                    seiten::in_bereichen(&seiten, &bereiche, usize::MAX),
                    bereiche.clone(),
                )
            } else if bereich_im_wunsch {
                let wahl = seiten::waehle(&seiten, &labels, &w.was, usize::MAX);
                let spanne = match (wahl.seiten.first(), wahl.seiten.last()) {
                    (Some(a), Some(e)) => vec![(a.seite, e.seite)],
                    _ => Vec::new(),
                };
                (wahl, spanne)
            } else if let Some((n, rest)) = kapitel {
                // A chapter named in the wish is resolved by bookmark or heading.
                match kapitel_von(vault, id, n).or_else(|| seiten::kapitel_seiten(&seiten, n)) {
                    Some(b) => {
                        let mut wahl = seiten::in_bereichen(&seiten, &[b], usize::MAX);
                        wahl.meldung = wahl.meldung.replacen(
                            "gewählte Seiten",
                            &format!("Kapitel {n}, Seiten"),
                            1,
                        );
                        if wahl.seiten.len() == 1 {
                            wahl.meldung = wahl.meldung.replacen("Seiten", "Seite", 1);
                        }
                        // A chapter's end comes from the outline and often is a blank page: no gaps named.
                        (wahl, Vec::new())
                    }
                    None => (seiten::waehle(&seiten, &labels, &rest, budget), Vec::new()),
                }
            } else {
                (seiten::waehle(&seiten, &labels, &w.was, budget), Vec::new())
            };
            if wahl.seiten.is_empty() && (!bereiche.is_empty() || bereich_im_wunsch) {
                return Err(kein_text());
            }
            text.push_str(&format!("\n## {pfad} (quelle `{pfad}`)\n"));
            let letzte = letzte.max(seiten.iter().map(|s| s.seite).max().unwrap_or(0));
            let g = seiten::lesestuecke(&wahl.seiten, &auswahl, letzte, budget, &pfad, &mut text);
            let mut meldung = wahl.meldung;
            if let Some(bis) = g.vorab_bis {
                let stuecke = if g.stuecke == 1 {
                    "1 Stück".to_string()
                } else {
                    format!("{} Stücken", g.stuecke)
                };
                meldung = meldung.replacen(
                    " gelesen",
                    &format!(", bis Seite {bis} gelesen, den Rest liest er in {stuecke}"),
                    1,
                );
            }
            if !g.luecken.is_empty() {
                meldung.push_str(&format!(", ohne Text: {}", seiten::seitenliste(&g.luecken)));
            }
            format!("{name}: {meldung}")
        };
        let mut e = json!({"art": "wb_quelle_gelesen", "datei": id, "text": zeile});
        if let Some(c) = &cortex {
            e["cortex"] = json!(c);
        }
        protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
        melde(&zeile);
        gelesen.push(zeile);
    }
    // N1: as in the exercise (F2), he picks the topic from the Cortex's list, never free text.
    let themen = match &cortex {
        Some(c) => protokoll::themen_des_cortex(vault, c)?,
        None => Vec::new(),
    };
    let themenliste = if themen.is_empty() {
        String::new()
    } else {
        let liste: String = themen
            .iter()
            .map(|t| format!("- {}: {}\n", t.id, t.titel))
            .collect();
        format!(
            "Schreib vor `Titel:` die Zeile `Thema: <Kennung aus der Themenliste oder \
             {THEMA_NEU}>`: das Thema, zu dem die Lektion am besten passt; passt keines, \
             `{THEMA_NEU}`. Kein freier Text.\nThemenliste (Kennung: Titel):\n{liste}"
        )
    };
    // 0.8.9, H4 (#920: the old order gave a lesson of text, every block was made live): the
    // plan first, so the window knows how many sections are planned, then a section per step.
    // The templates last, behind what changes from lesson to lesson.
    let plan = Id::new().to_string();
    let quellenwahl = thema_aus_quellen(vault, w)?;
    let was = if w.was.trim().is_empty() {
        quellenwahl.as_str()
    } else {
        w.was.trim()
    };
    let auswahl = if w.was.trim().is_empty() || quellenwahl.is_empty() {
        String::new()
    } else {
        format!("Gewählte Quellen und Kapitel: {quellenwahl}\n")
    };
    let fach = cortex
        .as_deref()
        .map(|c| protokoll::fach_des_cortex(vault, c))
        .transpose()?
        .flatten();
    let fachtext = cortex
        .as_deref()
        .map(|c| format!("Fach: {c}\n"))
        .unwrap_or_default();
    let vorwissen = crate::lehrhinweise::vorwissen(vault, jetzt, cortex.as_deref(), was)
        .or_else(|| fach.map(|id| {
            format!("Hol zuerst von selbst mit `lernstand` (`fach`: `{id}`, `thema`) die Vorwissen-Tabelle zum Thema.\n")
        }))
        .unwrap_or_default();
    let cortex_hinweis = cortex
        .as_deref()
        .and_then(|c| crate::cortex::fuer_tutor_nach_name(vault, c).ok().flatten())
        .unwrap_or_default();
    let lernprofil = crate::lehrhinweise::block(vault);
    let auftrag = format!(
        "Bereite eine Lektion vor: Du baust sie jetzt ganz fertig, sie wird später nur noch \
         abgespielt. Aufs Whiteboard kommt jetzt nichts (kein `brett_block`, kein \
         `kachel_bauen`).\n\
         {fachtext}Thema: {was}\n{auswahl}Stil: {stil}\n\
         Nutze das vorgegebene Fach. Suche kein Fach nach Namen.\n\
         Steht bei einer Quelle „Weiter gewählt“, lies den Rest mit dem dort genannten Werkzeug (`pdf_seiten` bzw. `datei_lesen`), bevor du den Plan schreibst.\n\
         {cortex_hinweis}{vorwissen}{lernprofil}\
         Zuerst die Lehrskizze (LK1), sieben Zeilen, jede höchstens {MAX_SKIZZE_ZEILE} Zeichen, \
         vor dem Plan: überleg, wie man das jemandem beibringt.\n\
         Ziel: <was er am Ende tun kann, als Infinitiv ohne „er“: „Energieerhaltung anwenden“; \
         die App setzt „Am Ende kannst du:“ davor>\n\
         Start: <woran er anknüpft; welche Lücke vorher kurz geklärt wird>\n\
         Hürde: <die eine Stelle, an der man hier scheitert; das falsche Bild>\n\
         Bild: <die eine Darstellung, die trägt, und was er darin sieht>\n\
         Beispiel: <vorgeführtes Beispiel> | <Variante, die er selbst macht>\n\
         Probe: <Aufgabe am Schluss, die das Ziel prüft>\n\
         Erklär-Auftrag: <ein Satz für den Start vor Kachel 1 und den Feynman-Check am Schluss, \
         z. B. „Am Ende erklärst du mir in 90 Sekunden, warum …“>\n\
         Dann der Plan. {reihenfolge} Inhalt und Schreibweise kommen immer aus der Quelle. \
         Schritt 1 der Lektion startet immer mit Einstieg/Motivation (Phänomen oder Frage) und \
         führt alle Symbole in einer kurzen Legende ein, bevor die erste Formel erscheint. \
         Schreib ihn genau in dieser Form, als Text vor dem ersten Werkzeug, ohne `#` und ohne \
         Codeblock; ein Schritt darf eine Rolle tragen (`einstieg`, `bild`, `kern`, `beispiel`, \
         `selbst`, `probe`), sie steht vor dem Titel in eckigen Klammern:\n\
         Titel: <Name des Whiteboards, kurz>\n1. [<Rolle>] <Schritt>\n   - <Teil>\n   - <Teil>\n2. <Schritt>\n\
         Dazu zwei, drei Fragen am Anfang, Multiple Choice, je eine Zeile zu einem Schritt, \
         ob er ihn schon kann:\n\
         F<Nummer des Schritts>: <Frage> | <richtige Antwort> | <falsche> | <falsche>\n\
         Wenige große Schritte, drei bis fünf, jeder ein ganzer Abschnitt und eine Kachel (KW5): \
         Alles, was zum Abschnitt gehört, steht in seiner Kachel, auch das Applet und das \
         Beispiel; aus dem Skriptum nennst du nur die Stelle, nicht seinen Text. Jede Zeile \
         kurz, höchstens {MAX_TITEL} Zeichen; LaTeX in $…$ nur in den Fragen und Antworten.\n\
         Layout-Standard: Plane jede Lektion verbindlich im 2D-Matrix-Raster (`raster`, `col`, \
         `row`, `spanB`×`spanH` aus 1×1, 2×1, 1×2, 2×2, 2×3, `buchstabe`, `aufdecken`, \
         `rechenrahmen` für Rechnung + Nebenformeln) statt als 1-Spalten-Stapel. Nutze die \
         passenden Kachelarten (`anwendung`, `abfrage` inkl. `feynman` 2×2, `rechenrahmen`, \
         `aufdecken`, `kopie`, `dreid`). Übergib bei `erklaer_bauen` immer `breite` und `hoehe` \
         in px passend zur geplanten Zelle: 1×1 = 560×440, 2×1 = 1160×440 (`einstieg`), \
         1×2 = 560×920 (`selbst`), 2×2 = 1160×920 (`bild`, `kern`, `beispiel`, `probe`), \
         2×3 = 1160×1400 (bei `kapitel`-Lektionen immer 1160×920, d. h. 2×2; \
         bei Rücklauf gilt die genannte Zellgröße).\n\
         Verlangt sein Wunsch mehrere Kapitel, ist jedes Kapitel ein Schritt mit der Rolle \
         `kapitel`, und die Abschnitte dieses Kapitels stehen als Teile darunter, drei bis \
         fünf je Kapitel, jeder eine Kachel; die Probe der Skizze stellt der letzte Abschnitt des letzten Kapitels. Die Kapitelabschnitte liegen dann ebenfalls im 2D-Matrix-Raster \
         (je 2×2 = 1160×920 px, Kachel 2.1, 2.2 …; Spalten nur auf bestehenden Alt-Brettern), und die Fragen am Anfang beziehen sich auf den Schritt, also \
         das Kapitel.\n\
         {themenliste}\
         Danach baust du zu jedem Schritt des Plans einen Abschnitt, mit `plan` {plan} und \
         seinem `punkt` (Schritt 1 ist `punkt` 0). Die Kachel eines Schritts mit der Rolle \
         `bild` zeigt das Bild der Skizze; die Fragen im Drehbuch prüfen das Ziel, die Hürde ist \
         eine der falschen Antworten:\n\
         - `erklaer_bauen`: die Erklärkachel des Schritts, aus einer Vorlage unten oder frei auf \
         dem Grundgerüst. Sie zeigt in ihren Schritten, was die Teile des Plans sagen. Schritt 1 \
         beginnt mit Einstieg/Motivation und einer Symbol-Legende vor der ersten Formel; bei \
         Gesetzen und Modellen zeigt die Kachel immer den relevanten Vergleich (Erwartung bzw. \
         klassische Vorhersage vs. Beobachtung/Experiment und wo der Unterschied liegt) statt \
         nur einer isolierten Kurve. Die \
         Antwort bringt die Probe: Schritte, Teile, Regler und Befunde. Befunde berichtigst du \
         und schickst die Kachel mit demselben `titel` noch einmal, höchstens einmal.\n\
         - `drehbuch_schreiben`: je Schritt der Kachel der Satz, den du sagst, und die Befehle \
         an die Kachel (nur Schritte, Teile und Regler aus der Probe), dazu ein, zwei Fragen mit \
         Rückmeldung je Antwort und alle Formeln des Abschnitts.\n\
         Frag nicht zurück. Der Nutzer hat Seiten, Kapitel und Stil vor dem Start gewählt; \
         ändere diese Auswahl nicht. Ist sonst etwas unklar, triff eine sinnvolle Annahme und \
         nenne sie in einem Satz über dem Plan.\n\
         Schick je Zug höchstens eine Kachel (`erklaer_bauen`), nie mehrere auf einmal, und halt \
         jede Kachel klein und schlank (nur das Nötige an HTML/JS). Außer dem Plan schreibst du \
         keinen Text: keine Liste, keine Zusammenfassung.\n\
         Was er gewählt hat:{quellen}\n\n{vorlagen}",
        stil = stil_text(&w.stil),
        reihenfolge = match w.stil.naehe {
            Naehe::Genau => {
                "Die großen Schritte bleiben in der Reihenfolge des Skriptums; innerhalb eines \
                 Schritts gilt der Lehrbogen (Einstieg, Bild, Kern, Beispiel, Selbst)."
            }
            Naehe::Darueber | Naehe::Uebersicht => {
                "Du darfst auch die großen Schritte umstellen, wenn der Lehrbogen es braucht \
                 (Einstieg, Bild, Kern, Beispiel, Selbst)."
            }
        },
        quellen = if text.is_empty() {
            " keine Quelle, frei erklären.".to_string()
        } else {
            format!("\n{}", crate::dialog::datenblock("quellen", &text))
        },
        vorlagen = crate::erklaer::vorlagen::kontext(),
    );
    Ok(Vorbereitung {
        auftrag,
        gelesen,
        plan: Some(plan),
        bilder,
        cortex,
    })
}

/// The pages of chapter `n` by the PDF's bookmarks, the highest level first.
fn kapitel_von(vault: &Vault, id: &str, n: u32) -> Option<(u32, u32)> {
    let g = pdf_gliederung(vault, id).ok().flatten()?;
    g.kapitel
        .iter()
        .filter(|k| seiten::ist_kapitel(&k.titel, n))
        .min_by_key(|k| k.ebene)
        .map(|k| (k.von, k.bis))
}

/// The selected files, page ranges and chapter titles, independently of any typed topic.
fn thema_aus_quellen(vault: &Vault, w: &LektionWunsch) -> Result<String> {
    let mut teile = Vec::new();
    for id in &w.quellen {
        let Some((pfad, _)) = datei_von(vault, id)? else {
            continue;
        };
        let name = dateiname(&pfad);
        let name = name.rsplit_once('.').map_or(name.as_str(), |(n, _)| n);
        let bereiche = bereiche_von(w, id);
        let mut t = name.to_string();
        if !bereiche.is_empty() {
            t.push_str(&format!(", {}", seiten::bereiche_text(&bereiche)));
        }
        // A selected chapter keeps its name even when an adjacent range was merged for reading.
        let mut kapitel = Vec::new();
        if !bereiche.is_empty() {
            if let Some(g) = pdf_gliederung(vault, id).ok().flatten() {
                for b in w.bereiche.iter().filter(|b| b.datei == *id) {
                    if let Some(k) = g
                        .kapitel
                        .iter()
                        .filter(|k| k.von == b.von && k.bis == b.bis)
                        .min_by_key(|k| k.ebene)
                    {
                        if !kapitel.contains(&k.titel) {
                            kapitel.push(k.titel.clone());
                        }
                    }
                }
            }
        }
        if !kapitel.is_empty() {
            t.push_str(&format!(" ({})", kapitel.join(", ")));
        }
        teile.push(t);
    }
    Ok(teile.join("; "))
}

/// The file identifier stored in a [`Quelle`]: fixed Datei-Vault ULID or PDF source path.
pub(super) fn quelle_ort(q: &Quelle) -> Option<&str> {
    q.datei.as_deref().or(q.pdf.as_deref())
}

/// The file of a fixed ID on this device: its path in its Datei-Vault and where it lies,
/// or a matching vault PDF in `quellen/dateien/` / PDF folders when `id` names a `.pdf`.
pub(super) fn datei_von(vault: &Vault, id: &str) -> Result<Option<(String, std::path::PathBuf)>> {
    if let Ok(kennung) = id.parse::<crate::Id>() {
        if let Some((dv_id, d)) = dateien::datei_nach_kennung(vault, kennung)? {
            if d.da {
                if let Some(wurzel) = dateien::vaults(vault)?
                    .into_iter()
                    .find(|dv| dv.id == dv_id)
                    .and_then(|dv| dv.pfad)
                {
                    let ort = std::path::Path::new(&wurzel).join(&d.pfad);
                    return Ok(Some((d.pfad, ort)));
                }
            }
        }
        return Ok(None);
    }
    if id.to_lowercase().ends_with(".pdf") {
        if let Some(f) = crate::pdf::fund(vault, id)? {
            let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(vault)?;
            if !crate::steuerung::pdf_verdeckt(&verdeckt, &f.quelle) {
                return Ok(Some((f.quelle, f.pfad)));
            }
        }
    }
    Ok(None)
}

fn stil_text(s: &Stil) -> String {
    let sprache = match s.sprache {
        Sprache::Einfach => "einfache Sprache",
        Sprache::Normal => "normale Sprache",
        Sprache::Fachlich => "fachliche Sprache",
    };
    let naehe = match s.naehe {
        Naehe::Genau => "genau wie im Skriptum",
        Naehe::Darueber => "über das Skriptum hinaus",
        Naehe::Uebersicht => "stark vereinfacht, als Übersicht",
    };
    let genau = match s.genauigkeit {
        Genauigkeit::Kurz => "kurz",
        Genauigkeit::Normal => "normal genau",
        Genauigkeit::Streng => "streng (mit wann es gilt)",
    };
    format!("{sprache}, {naehe}, {genau}")
}

/// The plan out of the tutor's answer: `Titel: …`, numbered lines are steps, `-` lines below
/// them their parts; anything else around it does not count. Checked like `wb_plan`. A last
/// step „Zusammenfassung“ goes: the core closes the lesson itself (`ENDE`), else he summed up
/// twice (PR #644, zweite Prüfung, Soll 3).
pub fn plan_aus(text: &str) -> Result<LektionPlan> {
    plan_mit(text, |_| String::new())
}

/// [`plan_aus`] for his wish (L6, #1101): steps without a title name the board after what he
/// asked for, else after the first step, instead of failing after the long preparation.
pub fn plan_zum_wunsch(text: &str, w: &LektionWunsch) -> Result<LektionPlan> {
    plan_mit(text, |p| {
        let was = w.was.trim();
        if was.is_empty() {
            p.schritte[0].titel.clone()
        } else {
            was.to_string()
        }
    })
}

/// The plan after preparing (LE1): the outline in his answer, else, when he built sections under
/// `abschnitte` but wrote no outline as text, one step per built section, named after its tile,
/// so the finished sections are not thrown away. The second comes with a note for the app's log.
pub fn plan_der_vorbereitung(
    vault: &Vault,
    text: &str,
    w: &LektionWunsch,
    abschnitte: Option<&str>,
) -> Result<(LektionPlan, Option<String>)> {
    if let Ok(p) = plan_zum_wunsch(text, w) {
        let hinweis = skizzen_hinweis(&p);
        return Ok((p, hinweis));
    }
    let kein_plan = || {
        crate::applog::schreibe(vault, "Lektion vorbereiten", &auszug(text));
        abgelehnt("Der Tutor konnte keinen Lernweg vorbereiten.")
    };
    let gebaut = match abschnitte {
        Some(id) => crate::erklaer::abschnitte(vault, id)?,
        None => Vec::new(),
    };
    let Some(letzter) = gebaut.last().map(|a| a.punkt) else {
        return Err(kein_plan());
    };
    let zeilen: String = (0..=letzter)
        .map(|k| {
            let titel = gebaut
                .iter()
                .find(|a| a.punkt == k)
                .and_then(|a| crate::tafeln::lesen(vault, &a.tafel).ok())
                .map(|i| {
                    i.tafel
                        .titel
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| format!("Abschnitt {}", k + 1));
            format!("{}. {titel}\n", k + 1)
        })
        .collect();
    let plan = plan_zum_wunsch(&zeilen, w).map_err(|_| kein_plan())?;
    let hinweis = format!(
        "Lektion vorbereiten: kein Plan als Text, Plan aus {} gebauten Abschnitten gebildet.",
        gebaut.len()
    );
    Ok((plan, Some(hinweis)))
}

/// LK1, point 4: a lesson without its sketch, or with lines missing, still runs; the note for
/// the app log says so, since a release build has no console and the tutor skipped a part of the
/// order. `None` when the sketch is whole.
fn skizzen_hinweis(plan: &LektionPlan) -> Option<String> {
    let Some(k) = &plan.skizze else {
        return Some(
            "Lektion vorbereiten: keine Lehrskizze (Ziel fehlt oder sie wurde nicht geschrieben), \
             die Lektion läuft wie bisher."
                .into(),
        );
    };
    let fehlt: Vec<&str> = [
        ("Start", &k.start),
        ("Hürde", &k.huerde),
        ("Bild", &k.bild),
        ("Beispiel", &k.beispiel),
        ("Probe", &k.probe),
    ]
    .into_iter()
    .filter(|(_, z)| z.is_none())
    .map(|(n, _)| n)
    .collect();
    (!fehlt.is_empty()).then(|| {
        format!(
            "Lektion vorbereiten: Lehrskizze unvollständig, es fehlen {}.",
            fehlt.join(", ")
        )
    })
}

/// Starts the error of a preparation that ended in a question instead of a plan (LZ1, 9): the
/// window shows the question with an answer field instead of an error.
pub const RUECKFRAGE: &str = "Rückfrage des Tutors: ";

/// His question, if the answer has no steps and ends in one: its last line, short.
fn rueckfrage(text: &str) -> Option<String> {
    let t = text.trim_end();
    if !t.ends_with('?') {
        return None;
    }
    let zeile = t.lines().last()?.trim();
    let n = zeile.chars().count();
    Some(zeile.chars().skip(n.saturating_sub(400)).collect())
}

/// The order again with his answer to [`RUECKFRAGE`]; an empty answer is „Mach einfach“.
pub fn auftrag_mit_antwort(auftrag: &str, frage: &str, antwort: &str) -> String {
    let antwort = antwort.trim();
    let dazu = if antwort.is_empty() {
        "Er überlässt es dir: Triff selbst eine sinnvolle Annahme und plane.".to_string()
    } else {
        format!("Seine Antwort: {antwort}\nPlane jetzt danach.")
    };
    format!("{auftrag}\n\nDu hast vorhin zurückgefragt: „{frage}“\n{dazu} Frag nicht noch einmal.")
}

/// Error when a tutor reply contains no numbered steps: surfaces a question (`RUECKFRAGE`) or
/// raw excerpt so non-empty prose is never reported as empty (L13, LV1974).
pub(super) fn ohne_schritte_fehler(text: &str) -> crate::Error {
    if let Some(frage) = rueckfrage(text) {
        return abgelehnt(format!("{RUECKFRAGE}{frage}"));
    }
    abgelehnt(if text.trim().is_empty() {
        "Der Tutor hat aufgehört, ohne etwas zu schreiben: seine Antwort war leer. Bitte noch \
         einmal vorbereiten."
            .to_string()
    } else {
        format!(
            "Der Tutor hat geantwortet, aber ich finde darin keine nummerierten Schritte. \
             Seine Antwort: „{}“ Bitte noch einmal vorbereiten.",
            auszug(text)
        )
    })
}

fn plan_mit(text: &str, ersatz: impl Fn(&LektionPlan) -> String) -> Result<LektionPlan> {
    let mut plan = gliederung(text);
    if plan.schritte.is_empty() {
        return Err(ohne_schritte_fehler(text));
    }
    if plan.titel.is_empty() {
        plan.titel = ersatz(&plan);
    }
    // A long title is cut, not refused after the long preparation (L9, #1109).
    plan.titel = auf_zeile(&plan.titel);
    if plan.schritte.len() > 1
        && plan
            .schritte
            .last()
            .is_some_and(|s| s.titel.to_lowercase().starts_with("zusammenfass"))
    {
        plan.schritte.pop();
    }
    pruefe(&plan, &[], None).map_err(|f| {
        abgelehnt(format!(
            "Der Plan des Tutors ließ sich nicht lesen ({f}). Bitte noch einmal vorbereiten."
        ))
    })?;
    // The questions are a help, not the plan: one the log would refuse is left out, not the plan.
    let x = Id::new().to_string();
    let n = plan.schritte.len();
    plan.fragen.retain(|f| {
        f.schritt < n && super::pruefe_element(&protokoll::als_frage(&frage(&x, &x, &x, f))).is_ok()
    });
    plan.fragen.truncate(3);
    // The tutor writes the right answer first; Fisher-Yates from the question content shuffles all
    // options uniformly while keeping the same plan deterministic.
    for f in plan.fragen.iter_mut() {
        let seed = format!("{}\0{}", f.text, f.optionen.join("\0"));
        let ordnung = crate::frage::reihenfolge(&seed, f.optionen.len());
        let alt = std::mem::take(&mut f.optionen);
        f.optionen = ordnung.iter().map(|&i| alt[i].clone()).collect();
        f.richtig = ordnung.iter().position(|&i| i == f.richtig).unwrap_or(0);
    }
    Ok(plan)
}

/// `wb_frage` of a question at the start, with `form` „einstieg“.
fn frage(brett: &str, id: &str, plan: &str, f: &EinstiegFrage) -> Map<String, Value> {
    let optionen: Vec<Value> = f.optionen.iter().map(|o| json!({"text": o})).collect();
    let e = json!({"art": "wb_frage", "brett": brett, "frage": id, "plan": plan,
        "form": "einstieg", "text": f.text, "optionen": optionen, "richtig": [f.richtig]});
    e.as_object().cloned().unwrap_or_default()
}

/// A line of the outline, cut to what `wb_plan` takes ([`MAX_TITEL`] characters): at a gap
/// between words, never inside `$…$`, with „…“ so the cut shows (3022).
fn auf_zeile(t: &str) -> String {
    if t.chars().count() <= MAX_TITEL {
        return t.to_string();
    }
    let mut schnitt = crate::ki::Zuschnitt::mit(usize::MAX, MAX_TITEL - 2);
    schnitt.stueck(t);
    let (kurz, _) = schnitt.ende();
    if !kurz.is_empty() {
        return format!("{kurz} …");
    }
    // One word or one formula fills the whole line: half a formula stays readable only as text.
    let kurz: String = t
        .chars()
        .filter(|&c| c != '$')
        .take(MAX_TITEL - 1)
        .collect();
    format!("{kurz}…")
}

/// The outline as written, steps and parts cut to a line of the log, else unchecked.
fn gliederung(text: &str) -> LektionPlan {
    let mut titel = String::new();
    let mut schritte: Vec<WbPlanSchritt> = Vec::new();
    let mut fragen = Vec::new();
    let mut thema = None;
    let mut skizze: Option<Lehrskizze> = None;
    let mut rollen: Vec<String> = Vec::new();
    let mut lehren = Vec::new();
    for zeile in text.lines() {
        // Models dress the plan in Markdown: `## Titel: …`, `### 1. …`, `**Titel:**` (L6, #1101).
        let z = zeile.trim().replace("**", "");
        let ueberschrift = z.starts_with('#');
        let z = z.trim().trim_start_matches('#').trim();
        if let Some(t) = kopf(z, "Titel") {
            titel = t.to_string();
        } else if let Some(t) = kopf(z, "Thema") {
            let t = t.trim().trim_matches(['`', '<', '>', '„', '“', '"']).trim();
            thema = Some(t.to_string()).filter(|t| !t.is_empty());
        } else if let Some(k) = skizzen_zeile(z).filter(|_| schritte.is_empty()) {
            // Only before the first step: later a line like this is prose.
            let sk = skizze.get_or_insert_with(Lehrskizze::default);
            let (feld, text) = k;
            match feld {
                "Ziel" => sk.ziel = text,
                "Start" => sk.start = Some(text),
                "Huerde" => sk.huerde = Some(text),
                "Bild" => sk.bild = Some(text),
                "Beispiel" => sk.beispiel = Some(text),
                "ErklaerAuftrag" => sk.erklaer_auftrag = Some(text),
                _ => sk.probe = Some(text),
            }
        } else if let Some(l) = lehre_zeile(z) {
            lehren.push(l);
        } else if let Some(f) = einstieg_aus(z) {
            fragen.push(f);
        } else if let Some(t) = z.strip_prefix(['-', '*', '•']) {
            if let Some(s) = schritte.last_mut() {
                s.teile.push(auf_zeile(t.trim()));
            }
        } else if let Some(t) = schritt_aus(z, ueberschrift) {
            let (rolle, t) = rolle_aus(t);
            rollen.push(rolle.to_string());
            schritte.push(WbPlanSchritt {
                titel: auf_zeile(t),
                teile: Vec::new(),
                merkmal: None,
                falle: None,
                feynman: Vec::new(),
            });
        }
    }
    for (nr, merkmal, falle, feynman) in lehren {
        for s in schritte
            .iter_mut()
            .filter(|s| erste_zahl(&s.titel).as_deref() == Some(nr.as_slice()))
        {
            s.merkmal = merkmal.clone().or(s.merkmal.take());
            s.falle = falle.clone().or(s.falle.take());
            if !feynman.is_empty() {
                s.feynman = feynman.clone();
            }
        }
    }
    let skizze = skizze.filter(|k| !k.ziel.is_empty()).map(|mut k| {
        k.rollen = if rollen.iter().all(String::is_empty) {
            Vec::new()
        } else {
            rollen
        };
        k
    });
    LektionPlan {
        titel,
        schritte,
        fragen,
        thema,
        skizze,
        loesung: None,
    }
}

/// A line of the lesson sketch: `Ziel:`, `Start:`, `Hürde:` (also `Huerde`), `Bild:`, `Beispiel:`,
/// `Probe:` or `Erklär-Auftrag:` (also `Erklaer-Auftrag`, `Erklärauftrag`, `Erklaerauftrag`), with
/// Markdown dress allowed; the key as `Huerde`/`ErklaerAuftrag` and the text cut to
/// [`MAX_SKIZZE_ZEILE`] characters. Empty text is no line.
fn skizzen_zeile(z: &str) -> Option<(&'static str, String)> {
    const KOEPFE: [(&str, &str); 11] = [
        ("Ziel", "Ziel"),
        ("Start", "Start"),
        ("Hürde", "Huerde"),
        ("Huerde", "Huerde"),
        ("Bild", "Bild"),
        ("Beispiel", "Beispiel"),
        ("Probe", "Probe"),
        ("Erklär-Auftrag", "ErklaerAuftrag"),
        ("Erklaer-Auftrag", "ErklaerAuftrag"),
        ("Erklärauftrag", "ErklaerAuftrag"),
        ("Erklaerauftrag", "ErklaerAuftrag"),
    ];
    let z = z.trim_start_matches(['-', '*', '•', ' ']);
    KOEPFE.iter().find_map(|(wort, key)| {
        let t = kopf(z, wort)?.trim_matches(['`', '<', '>']).trim();
        let t: String = t.chars().take(MAX_SKIZZE_ZEILE).collect();
        (!t.is_empty()).then_some((*key, t))
    })
}

/// The heads of the parts of a [`lehre_zeile`]; one of them ends the Feynman points.
const LEHRE_KOEPFE: &[&str] = &[
    "Angaben", "Hinweis", "Theorie", "Merkmal", "Falle", "Feynman",
];

/// Task number, Merkmal, Falle and Feynman points of a [`lehre_zeile`].
type LehreZeile = (Vec<u32>, Option<String>, Option<String>, Vec<String>);

/// Whether `z` is a [`lehre_zeile`] carrying at least one of `Merkmal`, `Falle` or `Feynman`.
pub(super) fn ist_lehre_zeile(z: &str) -> bool {
    lehre_zeile(z).is_some()
}

/// The line under an exercise plan per task (LK6): `Aufgabe <n>: Angaben …; Merkmal: …;
/// Falle: …; Feynman: … | … | …`. Any part may be missing (not all), each cut to
/// [`MAX_SKIZZE_ZEILE`] characters, the Feynman points (NO9b) split at `|`, at most
/// [`protokoll::MAX_FEYNMAN`]; the rest of the line stays the tutor's own notes.
fn lehre_zeile(z: &str) -> Option<LehreZeile> {
    let rest = z
        .get(..7)
        .filter(|k| k.eq_ignore_ascii_case("aufgabe"))
        .map(|_| &z[7..])?;
    let (nr, rest) = rest.split_once(':')?;
    let nr = erste_zahl(nr).filter(|_| nr.trim().starts_with(|c: char| c.is_ascii_digit()))?;
    let teil = |wort: &str| {
        // Models end the parts with `;` or with a sentence: `Angaben …. Falle: …`.
        rest.split(';').flat_map(|t| t.split(". ")).find_map(|t| {
            let t = kopf(t.trim(), wort)?
                .trim_matches(['`', '<', '>', '.'])
                .trim();
            let t: String = t.chars().take(MAX_SKIZZE_ZEILE).collect();
            (!t.is_empty()).then_some(t)
        })
    };
    // Without any part it is no such line: `### Aufgabe 3: …` may be a step.
    let (merkmal, falle) = (teil("Merkmal"), teil("Falle"));
    // NO9b: the points are short phrases split at `|`; a `. ` or `;` inside one does not end the
    // part, only the next part's head (`; Falle: …`, `. Theorie: …`) does.
    let grenzen = |t: &str| -> Vec<usize> {
        t.match_indices(';')
            .map(|(i, _)| i + 1)
            .chain(t.match_indices(". ").map(|(i, _)| i + 2))
            .collect()
    };
    let feynman: Vec<String> = std::iter::once(0)
        .chain(grenzen(rest))
        .find_map(|i| kopf(rest[i..].trim(), "Feynman"))
        .map(|t| {
            let mut ende: Vec<usize> = grenzen(t);
            ende.sort_unstable();
            let ende = ende
                .into_iter()
                .find(|&i| {
                    LEHRE_KOEPFE
                        .iter()
                        .any(|k| kopf(t[i..].trim(), k).is_some())
                })
                .map_or(t.len(), |i| t[..i].trim_end_matches(['.', ' ']).len());
            t[..ende].trim_end_matches(';')
        })
        .map(|t| {
            t.split('|')
                .map(|p| p.trim().trim_matches(['`', '<', '>', '.']).trim())
                .filter(|p| !p.is_empty())
                .map(|p| p.chars().take(MAX_SKIZZE_ZEILE).collect())
                .take(protokoll::MAX_FEYNMAN)
                .collect()
        })
        .unwrap_or_default();
    (merkmal.is_some() || falle.is_some() || !feynman.is_empty())
        .then_some((nr, merkmal, falle, feynman))
}

/// The first task number in `t` (`Aufgabe 3: …` → `[3]`, `Aufgabe 9.1: …` → `[9, 1]`,
/// `3. Kinematik` → `[3]`). Keeps dot-separated sub-numbers so `9.1` and `9.2` do not collide.
fn erste_zahl(t: &str) -> Option<Vec<u32>> {
    let start = t.find(|c: char| c.is_ascii_digit())?;
    let mut rest = &t[start..];
    let mut teile = Vec::new();
    loop {
        let ende = rest
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(rest.len());
        teile.push(rest[..ende].parse().ok()?);
        rest = &rest[ende..];
        let Some(nach_punkt) = rest.strip_prefix('.') else {
            break;
        };
        if !nach_punkt.starts_with(|c: char| c.is_ascii_digit()) {
            break;
        }
        rest = nach_punkt;
    }
    Some(teile)
}

/// `[bild] Titel` → (`bild`, `Titel`); a bracket that is no role stays in the title.
fn rolle_aus(t: &str) -> (&str, &str) {
    let Some(rest) = t.strip_prefix('[') else {
        return ("", t);
    };
    match rest.split_once(']') {
        Some((r, titel))
            if ROLLEN.contains(&r.trim().to_lowercase().as_str()) && !titel.trim().is_empty() =>
        {
            let r = ROLLEN
                .iter()
                .find(|x| **x == r.trim().to_lowercase())
                .copied()
                .unwrap_or("");
            (r, titel.trim())
        }
        _ => ("", t),
    }
}

/// The title of a step line: `1. …`, `1) …`, `1: …`, `1 – …`, `Schritt 1: …` or, in a heading,
/// `Schritt 1 …` (L13, #1136: models number their plan in all of these). Prose must stay prose
/// (Prüfer, #1138): a mark needs a space after it, a dash a letter, the number at most two
/// digits, so `10:30 Uhr`, `1:1`, `2024: Einstein`, `5 - 3 = 2` and „Schritt 1 und 2 …“ are text.
fn schritt_aus(z: &str, ueberschrift: bool) -> Option<&str> {
    let wort = z
        .get(..7)
        .filter(|w| w.eq_ignore_ascii_case("schritt"))
        .map(|_| z[7..].trim_start());
    let rest = wort.unwrap_or(z);
    let ende = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    if !(1..=2).contains(&ende) {
        return None;
    }
    let nach = &rest[ende..];
    let t = if let Some(t) = nach.strip_prefix(['.', ')', ':']) {
        t.starts_with(' ').then_some(t)?
    } else if let Some(t) = nach
        .strip_prefix(' ')
        .and_then(|n| n.strip_prefix(['–', '—', '-']))
    {
        let t = t.strip_prefix(' ')?;
        t.starts_with(char::is_alphabetic).then_some(t)?
    } else if wort.is_some() && ueberschrift && nach.starts_with(' ') {
        nach
    } else {
        return None;
    };
    Some(t.trim()).filter(|t| !t.is_empty())
}

/// A word that looks like a key: `sk-…`, or a long run of hex or Base64 with letters and digits.
fn schluessel(w: &str) -> bool {
    let w = w.trim_matches(|c: char| !c.is_ascii_alphanumeric());
    w.contains("sk-")
        || (w.len() >= 24
            && w.chars()
                .all(|c| c.is_ascii_alphanumeric() || "+/=_-".contains(c))
            && w.chars().any(|c| c.is_ascii_digit())
            && w.chars().any(|c| c.is_ascii_alphabetic()))
}

/// His answer, shortened for a message: its start and end (where a cut answer shows), keys
/// masked (also the word after „Bearer“), on one line.
fn auszug(text: &str) -> String {
    const RAND: usize = 120;
    let mut nach_bearer = false;
    let flach = text
        .split_whitespace()
        .map(|w| {
            let weg = nach_bearer || schluessel(w);
            nach_bearer = w.eq_ignore_ascii_case("bearer");
            if weg {
                "…"
            } else {
                w
            }
        })
        .collect::<Vec<_>>()
        .join(" ");
    let flach: Vec<char> = flach.chars().collect();
    if flach.len() <= 2 * RAND {
        return flach.into_iter().collect();
    }
    let anfang: String = flach[..RAND].iter().collect();
    let ende: String = flach[flach.len() - RAND..].iter().collect();
    format!("{anfang} … {ende}")
}

/// The rest of a line `<wort>: …`, any case, with emphasis (`*`, `_`) and a space before the colon.
pub(super) fn kopf<'a>(z: &'a str, wort: &str) -> Option<&'a str> {
    let z = z.trim_start_matches(['*', '_']);
    let rest = z
        .get(wort.len()..)
        .filter(|_| z[..wort.len()].eq_ignore_ascii_case(wort))?;
    let rest = rest.trim_start_matches(['*', '_', ' ']).strip_prefix(':')?;
    Some(rest.trim().trim_matches(['*', '_']).trim())
}

/// `F<step>: <question> | <right answer> | <wrong> …`, the right answer still first.
fn einstieg_aus(z: &str) -> Option<EinstiegFrage> {
    let (nr, rest) = z.strip_prefix('F')?.split_once(':')?;
    let schritt = nr.trim().parse::<usize>().ok()?.checked_sub(1)?;
    let mut teile = ausser_formeln(rest).into_iter();
    let text = teile.next()?;
    let optionen: Vec<String> = teile.collect();
    // At least two answers, so the right one can move (`plan_aus`).
    (optionen.len() >= 2).then_some(EinstiegFrage {
        schritt,
        text,
        optionen,
        richtig: 0,
        gewaehlt: None,
        weiss_nicht: false,
        geraten: false,
    })
}

/// Splits at `|` outside `$…$`, so `$|\vec E|$` stays whole.
fn ausser_formeln(z: &str) -> Vec<String> {
    let mut teile = vec![String::new()];
    let mut formel = false;
    for c in z.chars() {
        match c {
            '|' if !formel => teile.push(String::new()),
            _ => {
                formel ^= c == '$';
                teile.last_mut().expect("never empty").push(c);
            }
        }
    }
    teile.iter().map(|t| t.trim().to_string()).collect()
}

/// The ticked pages of file `id` in the wish, sorted, overlapping or touching ranges joined, so
/// many ticked sections stay a short `abschnitt` (at most `MAX_TITEL`).
fn bereiche_von(w: &LektionWunsch, id: &str) -> Vec<(u32, u32)> {
    let mut b: Vec<(u32, u32)> = w
        .bereiche
        .iter()
        .filter(|b| b.datei == id)
        .map(|b| (b.von.min(b.bis), b.von.max(b.bis)))
        .collect();
    b.sort_unstable();
    let mut out: Vec<(u32, u32)> = Vec::new();
    for (a, e) in b {
        match out.last_mut() {
            Some(l) if a <= l.1.saturating_add(1) => l.1 = l.1.max(e),
            _ => out.push((a, e)),
        }
    }
    out
}

fn quellen_von(w: &LektionWunsch) -> Vec<Quelle> {
    w.quellen
        .iter()
        .map(|d| {
            // #1337: ticked pages lead the place in words, so each dot stays within them.
            let mut b = bereiche_von(w, d);
            let mut seiten_text = seiten::bereiche_text(&b);
            // Too many separate ranges for one line: their outer span, a little more than ticked.
            if seiten_text.chars().count() > MAX_TITEL {
                b = vec![(b[0].0, b[b.len() - 1].1)];
                seiten_text = seiten::bereiche_text(&b);
            }
            let was = w.was.trim();
            let abschnitt = if seiten_text.is_empty() {
                was.to_string()
            } else if was.is_empty() {
                seiten_text
            } else {
                // The pages must stay whole; „Was daraus?“ gives way (`abschnitt` ≤ MAX_TITEL).
                let platz = MAX_TITEL.saturating_sub(seiten_text.chars().count() + 2);
                let was: String = was.chars().take(platz).collect();
                format!("{seiten_text}; {}", was.trim_end())
            };
            Quelle {
                datei: Some(d.clone()),
                abschnitt: Some(abschnitt).filter(|a| !a.is_empty()),
                ..Quelle::default()
            }
        })
        .collect()
}

/// The rules of the lines it ends up in (`wb_angelegt` for the title, `wb_plan`), checked before
/// anything costs a call or a file.
pub(super) fn pruefe(
    plan: &LektionPlan,
    quellen: &[Quelle],
    stil: Option<&Stil>,
) -> std::result::Result<(), String> {
    if plan.titel.trim().is_empty() {
        return Err("`Titel:` fehlt".into());
    }
    let x = Id::new().to_string();
    let titel = json!({"art": "wb_angelegt", "brett": x, "titel": plan.titel});
    protokoll::pruefe(titel.as_object().expect("an object"))?;
    protokoll::pruefe(&plan_ereignis(
        &x,
        &x,
        "lektion",
        &plan.schritte,
        quellen,
        stil,
    ))
}

pub(super) fn plan_ereignis(
    brett: &str,
    plan: &str,
    ablauf: &str,
    schritte: &[WbPlanSchritt],
    quellen: &[Quelle],
    stil: Option<&Stil>,
) -> Map<String, Value> {
    // LK6: `merkmal` and `falle` go beside the steps, see `WbLehre`.
    let lehre: Vec<WbLehre> = schritte
        .iter()
        .enumerate()
        .filter(|(_, s)| s.merkmal.is_some() || s.falle.is_some() || !s.feynman.is_empty())
        .map(|(i, s)| WbLehre {
            schritt: i,
            merkmal: s.merkmal.clone(),
            falle: s.falle.clone(),
            feynman: s.feynman.clone(),
        })
        .collect();
    let schritte: Vec<WbPlanSchritt> = schritte
        .iter()
        .map(|s| WbPlanSchritt {
            merkmal: None,
            falle: None,
            feynman: Vec::new(),
            ..s.clone()
        })
        .collect();
    let mut e = json!({
        "art": "wb_plan", "brett": brett, "plan": plan, "ablauf": ablauf,
        "schritte": schritte,
    });
    if !lehre.is_empty() {
        e["lehre"] = json!(lehre);
    }
    if !quellen.is_empty() {
        e["quellen"] = json!(quellen);
    }
    if let Some(s) = stil {
        e["stil"] = json!(s);
    }
    let Value::Object(e) = e else {
        unreachable!("an object");
    };
    e
}

/// Creates a new board named after `titel` and logs the `wb_plan` event built by `baue`.
pub(super) fn oeffne_plan(
    vault: &Vault,
    cortex: Option<&str>,
    titel: &str,
    jetzt: DateTime<FixedOffset>,
    baue: impl Fn(&str, &str) -> Map<String, Value>,
) -> Result<Begonnen> {
    let probe = Id::new().to_string();
    protokoll::pruefe(&baue(&probe, &probe)).map_err(abgelehnt)?;
    let kopf = match cortex {
        Some(c) => whiteboards::anlegen_als(vault, c, titel, None, None, jetzt)?,
        None => whiteboards::anlegen_frei(vault, titel, None, jetzt)?,
    };
    whiteboards::thema_als_name(vault, &kopf.id, titel, jetzt)?;
    let id = Id::new().to_string();
    protokoll::schreibe(vault, baue(&kopf.id, &id), jetzt)?;
    Ok(Begonnen { kopf, plan: id })
}

/// Validates every prior-knowledge check question and answer before a board is created, so a
/// refused line cannot leave an orphaned board without its entry questions.
pub(crate) fn pruefe_fragen(plan: &LektionPlan) -> Result<()> {
    let x = Id::new().to_string();
    if plan.fragen.iter().any(|f| {
        f.gewaehlt
            .is_some_and(|g| g >= f.optionen.len() || f.weiss_nicht)
            || (f.geraten && f.gewaehlt != Some(f.richtig))
            || f.schritt >= plan.schritte.len()
            || super::pruefe_element(&protokoll::als_frage(&frage(&x, &x, &x, f))).is_err()
    }) {
        return Err(abgelehnt(
            "Eine Antwort am Anfang passt nicht zu ihrer Frage. Bitte noch einmal vorbereiten.",
        ));
    }
    Ok(())
}

/// Go: always a new whiteboard under the plan's title, named for good (`wb_umbenannt`, so the
/// first block's topic does not rename it), and `wb_plan`. The first „Weiter“ starts step one.
/// With questions at the start (K7b) the plan reacts to his answers: a step whose every question
/// he got right sits, one short dot without parts. Unless he skipped (no answer and no „weiß ich
/// nicht mehr“), every question goes into the log of the new board, an answer after its question
/// if he gave one, then `wb_einstieg`. The topic goes to `wb_plan` and fills the prior-knowledge
/// slip (`docs/format/whiteboard.md`, „Thema und Vorwissen einer Lektion“).
pub fn beginne(
    vault: &Vault,
    w: &LektionWunsch,
    plan: &LektionPlan,
    jetzt: DateTime<FixedOffset>,
) -> Result<Begonnen> {
    let quellen = quellen_von(w);
    pruefe(plan, &quellen, Some(&w.stil)).map_err(abgelehnt)?;
    let uebersprungen = plan
        .fragen
        .iter()
        .all(|f| f.gewaehlt.is_none() && !f.weiss_nicht);
    pruefe_fragen(plan)?;
    // N1 (code before AI): his „Welcher Teil?“ first, then the tutor's `Thema:` (an ID or a
    // title of the Cortex's list, or `neu`), then the plan's title; same resolver as MCP
    // `lernstand`. Anything else stays „ohne Thema“.
    let cortex = cortex_fuer_wunsch(vault, w)?;
    let themen = cortex
        .as_deref()
        .and_then(|c| protokoll::themen_des_cortex(vault, c).ok())
        .unwrap_or_default();
    let eindeutig = |s: &str| match protokoll::thema_aufloesen(&themen, s) {
        protokoll::ThemaTreffer::Eindeutig(t) => Some(t),
        _ => None,
    };
    let gewaehlt = plan.thema.as_deref();
    let thema = eindeutig(&w.was)
        .or_else(|| {
            gewaehlt.and_then(|t| themen.iter().find(|x| x.id == t).cloned().or(eindeutig(t)))
        })
        .or_else(|| eindeutig(&plan.titel));
    let thema_feld = thema
        .as_ref()
        .map(|t| t.id.clone())
        .or_else(|| gewaehlt.filter(|t| *t == THEMA_NEU).map(str::to_string));
    let mut schritte = plan.schritte.clone();
    let mut sitzen = Vec::new();
    for (i, s) in schritte.iter_mut().enumerate() {
        // Every question of the step right and confident: one he did not know, guessed, or left open keeps it (#1930).
        let mut dazu = plan.fragen.iter().filter(|f| f.schritt == i).peekable();
        if dazu.peek().is_some() && dazu.all(|f| f.gewaehlt == Some(f.richtig) && !f.geraten) {
            sitzen.push(i);
            s.teile.clear();
        }
    }
    let b = oeffne_plan(vault, cortex.as_deref(), &plan.titel, jetzt, |brett, id| {
        let mut e = plan_ereignis(brett, id, "lektion", &schritte, &quellen, Some(&w.stil));
        if !sitzen.is_empty() {
            e.insert("sitzen".into(), json!(sitzen));
        }
        if let Some(t) = &thema_feld {
            e.insert("thema".into(), t.as_str().into());
        }
        e
    })?;
    // LK1: the sketch goes into the log of the new board. A line the log would refuse is logged;
    // never a reason to stop the lesson.
    if let Some(k) = plan.skizze.as_ref().filter(|k| !k.ziel.is_empty()) {
        let mut e = json!({"art": "wb_skizze", "brett": b.kopf.id, "plan": b.plan, "ziel": k.ziel});
        for (key, v) in [
            ("start", &k.start),
            ("huerde", &k.huerde),
            ("bild", &k.bild),
            ("beispiel", &k.beispiel),
            ("probe", &k.probe),
            ("erklaer_auftrag", &k.erklaer_auftrag),
        ] {
            if let Some(v) = v {
                e[key] = v.as_str().into();
            }
        }
        if !k.rollen.is_empty() {
            e["rollen"] = json!(k.rollen);
        }
        if let Err(err) =
            protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)
        {
            crate::applog::schreibe(
                vault,
                "Lektion",
                &format!("Lehrskizze nicht gespeichert (Brett {}): {err}", b.kopf.id),
            );
        }
    } else {
        // LK1: the model was asked for a sketch and gave none; the lesson goes on without it.
        crate::applog::schreibe(
            vault,
            "Lektion",
            &format!("Lehrskizze fehlt im Plan (Brett {})", b.kopf.id),
        );
    }
    // 0.8, I3: populate the prior-knowledge slip from E2's brain table at the start of a lesson.
    let mut vorwissen = false;
    if let Some((tid, ttitel)) = thema.and_then(|t| t.id.parse::<Id>().ok().map(|id| (id, t.titel)))
    {
        // Logged, not raised: a failing brain must not stop the lesson, but must show (Befund 1), in
        // the app log so a release build has it too.
        match crate::gehirn::tabelle::tabelle(vault, jetzt, tid, Some(ttitel)) {
            Ok(tab) => match super::zettel::vorwissen_aus_tabelle(vault, &b.kopf.id, &tab, jetzt) {
                Ok(ids) => vorwissen = !ids.is_empty(),
                Err(err) => crate::applog::schreibe(
                    vault,
                    "Lektion",
                    &format!("Vorwissen nicht gelegt (Brett {}): {err}", b.kopf.id),
                ),
            },
            Err(err) => crate::applog::schreibe(
                vault,
                "Lektion",
                &format!("Gehirn-Tabelle fehlt (Thema {tid}): {err}"),
            ),
        }
    }
    // Go without an answer is no skip while the slip asks him: its own `wb_einstieg` follows.
    if plan.fragen.is_empty() || (uebersprungen && vorwissen) {
        return Ok(b);
    }
    schreibe_einstieg(
        vault,
        &b.kopf.id,
        &b.plan,
        &plan.fragen,
        &quellen,
        uebersprungen,
        jetzt,
    )?;
    Ok(b)
}

/// Logs the answered or skipped pre-check questions (`wb_frage`, `wb_frage_beantwortet` /
/// `wb_frage_uebergangen`, `wb_einstieg`) for a newly started lesson or exercise board.
pub(crate) fn schreibe_einstieg(
    vault: &Vault,
    brett: &str,
    plan_id: &str,
    fragen: &[EinstiegFrage],
    quellen: &[Quelle],
    uebersprungen: bool,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    if fragen.is_empty() {
        return Ok(());
    }
    let mut ids = Vec::new();
    for f in fragen.iter().filter(|_| !uebersprungen) {
        let id = Id::new().to_string();
        protokoll::schreibe(vault, frage(brett, &id, plan_id, f), jetzt)?;
        if let Some(g) = f.gewaehlt {
            let mut antwort = json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": id,
                "gewaehlt": g});
            if f.geraten {
                antwort["geraten"] = true.into();
            }
            protokoll::schreibe(
                vault,
                antwort.as_object().cloned().unwrap_or_default(),
                jetzt,
            )?;
        } else {
            // Passed over at once, or the new board would show it as its open question.
            let mut weg = json!({"art": "wb_frage_uebergangen", "brett": brett, "frage": id});
            if f.weiss_nicht {
                weg["weiss_nicht"] = true.into();
            }
            protokoll::schreibe(vault, weg.as_object().cloned().unwrap_or_default(), jetzt)?;
        }
        ids.push(id);
    }
    let mut e = json!({"art": "wb_einstieg", "brett": brett, "plan": plan_id});
    if ids.is_empty() {
        e["uebersprungen"] = true.into();
    } else {
        e["fragen"] = json!(ids);
    }
    if let Some(q) = quellen.first() {
        e["quelle"] = json!(q);
    }
    protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(())
}

/// True when `text` is a free-mode plan proposal („Daraus mache ich N Schritte:\n1. …“), matching
/// `app/src/brett/lektion.ts::istVorschlag`.
pub fn ist_vorschlag(text: &str) -> bool {
    let klein = text.to_lowercase();
    klein.contains("daraus mache ich")
        && text.lines().any(|z| {
            let t = z.trim_start();
            t.starts_with("1. ") || t.starts_with("1) ")
        })
        && !gliederung(text).schritte.is_empty()
}

/// A big topic in free mode (test point 12): after Enter, the steps of the tutor's
/// „daraus mache ich drei Schritte“ become `wb_plan` with `ablauf: frei` on the open board, so
/// „Weiter“ and `stand` walk it like a lesson. Back comes the plan's ID; a `Titel:` is not needed.
/// If another plan (lesson, exercise or free) is still running on `brett`, accepting the new plan
/// ends the old one cleanly with `wb_plan_ende` first (Z4-K, item 5).
pub fn plan_frei(
    vault: &Vault,
    brett: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<String> {
    super::finde(vault, brett)?;
    let id = Id::new().to_string();
    let e = plan_ereignis(brett, &id, "frei", &gliederung(text).schritte, &[], None);
    protokoll::pruefe(&e)
        .map_err(|f| abgelehnt(format!("Der Plan des Tutors ließ sich nicht lesen ({f}).")))?;
    if let Some(l) = laufend(vault, brett)? {
        let ende = json!({"art": "wb_plan_ende", "brett": brett, "plan": l.plan});
        protokoll::schreibe(vault, ende.as_object().cloned().unwrap_or_default(), jetzt)?;
    }
    protokoll::schreibe(vault, e, jetzt)?;
    Ok(id)
}

/// Moves a just-started free plan (`ablauf: frei`) from the open board `von` onto a newly created
/// whiteboard `nach` when the tutor opens a new board for its first step (Z3-K, test point 12:
/// big topic from a full whiteboard left the plan and dots on the old board). Only moves when no
/// `wb_block` was laid on `von` since the `wb_plan`, so an older plan is never stolen.
pub fn uebernehme_frei(
    vault: &Vault,
    von: &str,
    nach: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<bool> {
    if von == nach {
        return Ok(false);
    }
    let Some(l) = laufend(vault, von)?.filter(|l| l.ablauf == "frei") else {
        return Ok(false);
    };
    let log = protokoll::lesen(vault, Some(von))?;
    let ab = log
        .iter()
        .rposition(|e| {
            e.get("art") == Some(&json!("wb_plan")) && e.get("plan") == Some(&json!(l.plan))
        })
        .unwrap_or(log.len());
    if log[ab..]
        .iter()
        .any(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"))
    {
        return Ok(false);
    }
    let neu_plan = Id::new().to_string();
    let e = plan_ereignis(nach, &neu_plan, "frei", &l.schritte, &[], None);
    protokoll::schreibe(vault, e, jetzt)?;
    if let Some((s, t)) = l.bei {
        let mut schritt =
            json!({"art": "wb_schritt", "brett": nach, "plan": neu_plan, "schritt": s});
        if let Some(t) = t {
            schritt["teil"] = t.into();
        }
        protokoll::schreibe(
            vault,
            schritt.as_object().cloned().unwrap_or_default(),
            jetzt,
        )?;
    }
    let ende = json!({"art": "wb_plan_ende", "brett": von, "plan": l.plan});
    protokoll::schreibe(vault, ende.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(true)
}

/// The last plan of a board as its log has it.
pub(super) struct Lauf {
    pub(super) plan: String,
    pub(super) ablauf: String,
    pub(super) schritte: Vec<WbPlanSchritt>,
    /// The dot it is at: step and part; `None` before the first „Weiter“.
    pub(super) bei: Option<(usize, Option<usize>)>,
    pub(super) fertig: bool,
    stil: Option<Stil>,
    pub(super) quellen: Vec<Quelle>,
    /// Of an exercise: „ich rechne selbst“ (else „nur zeigen“) and theory before each task.
    pub(super) selbst: bool,
    pub(super) theorie_zuerst: bool,
    /// Generated from a script without an exercise sheet (LV1974): never cut out from the PDF.
    pub(super) erzeugen: bool,
    /// The steps he had right at the start (K7b).
    pub(super) sitzen: Vec<usize>,
    /// Backward-fading stage applied to the prepared solution sheet at Go (#2123).
    pub(super) ausblend_stufe: Option<crate::gehirn::AusblendStufe>,
    /// Where the learner writes in an exercise, read from `wb_plan.schreibort` (0.9, WBB1).
    pub(super) schreibort: Option<super::uebung::Schreibort>,
    /// The lesson sketch of this plan (LK2), from its `wb_skizze`.
    skizze: Option<Lehrskizze>,
}

/// The sketch the tutor wrote for `plan`, from the newest `wb_skizze` of it; `None` without one.
fn skizze_aus_log(log: &protokoll::Ereignisse, plan: &Value) -> Option<Lehrskizze> {
    let e = log.iter().rev().find(|e| {
        e.get("art").and_then(Value::as_str) == Some("wb_skizze") && e.get("plan") == Some(plan)
    })?;
    let text = |k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
    Some(Lehrskizze {
        ziel: text("ziel")?,
        start: text("start"),
        huerde: text("huerde"),
        bild: text("bild"),
        beispiel: text("beispiel"),
        probe: text("probe"),
        erklaer_auftrag: text("erklaer_auftrag"),
        rollen: e
            .get("rollen")
            .and_then(Value::as_array)
            .map(|l| {
                l.iter()
                    .map(|r| r.as_str().unwrap_or_default().to_string())
                    .collect()
            })
            .unwrap_or_default(),
    })
}

pub(super) fn lauf(vault: &Vault, brett: &str) -> Result<Option<Lauf>> {
    let log = protokoll::lesen_ref(vault, Some(brett))?;
    let art = |e: &Map<String, Value>, a: &str| e.get("art").and_then(Value::as_str) == Some(a);
    let Some(p) = log.iter().rev().find(|e| art(e, "wb_plan")) else {
        return Ok(None);
    };
    // The log checked these on writing; a line it cannot read is no plan.
    let lies = |k: &str| p.get(k).cloned().unwrap_or(Value::Null);
    let Ok(mut schritte) = serde_json::from_value::<Vec<WbPlanSchritt>>(lies("schritte")) else {
        return Ok(None);
    };
    for l in serde_json::from_value::<Vec<WbLehre>>(lies("lehre")).unwrap_or_default() {
        if let Some(s) = schritte.get_mut(l.schritt) {
            (s.merkmal, s.falle, s.feynman) = (l.merkmal, l.falle, l.feynman);
        }
    }
    let plan = lies("plan");
    let von_ihm = |e: &&Map<String, Value>| e.get("plan") == Some(&plan);
    let bei = log
        .iter()
        .rev()
        .filter(von_ihm)
        .find(|e| art(e, "wb_schritt"))
        .and_then(|e| {
            let s = e
                .get("schritt")?
                .as_u64()
                .and_then(|v| usize::try_from(v).ok())?;
            let schritt = schritte.get(s)?;
            let t = match e.get("teil") {
                None | Some(Value::Null) => None,
                Some(v) => {
                    let t = v.as_u64().and_then(|v| usize::try_from(v).ok())?;
                    schritt.teile.get(t)?;
                    Some(t)
                }
            };
            Some((s, t))
        });
    let lauf = Lauf {
        plan: plan.as_str().unwrap_or_default().to_string(),
        ablauf: lies("ablauf").as_str().unwrap_or_default().to_string(),
        schritte,
        bei,
        // KW3: a `wb_schritt` after the end („Von hier weiter“ in a finished lesson) runs it again.
        fertig: log
            .iter()
            .filter(von_ihm)
            .rfind(|e| art(e, "wb_plan_ende") || art(e, "wb_schritt"))
            .is_some_and(|e| art(e, "wb_plan_ende")),
        stil: serde_json::from_value(lies("stil")).ok(),
        quellen: serde_json::from_value(lies("quellen")).unwrap_or_default(),
        // The newest of `wb_plan` and a `wb_selbst` at the solution tile (K6b).
        selbst: log
            .iter()
            .rev()
            .filter(von_ihm)
            .find_map(|e| e.get("selbst").and_then(Value::as_bool))
            .unwrap_or(true),
        theorie_zuerst: lies("theorie_zuerst").as_bool().unwrap_or(false),
        erzeugen: lies("erzeugen").as_bool().unwrap_or(false),
        sitzen: serde_json::from_value(lies("sitzen")).unwrap_or_default(),
        ausblend_stufe: serde_json::from_value(lies("ausblend_stufe")).ok(),
        schreibort: serde_json::from_value(lies("schreibort")).ok(),
        skizze: skizze_aus_log(&log, &plan),
    };
    Ok(Some(lauf))
}

pub(super) fn laufend(vault: &Vault, brett: &str) -> Result<Option<Lauf>> {
    Ok(lauf(vault, brett)?.filter(|l| !l.fertig))
}

/// The plan running on the board, or a lesson there that ended (KW3: „Von hier weiter“ takes it
/// up again, days later too).
pub fn lektion_oder_laufend(vault: &Vault, brett: &str) -> Result<Option<String>> {
    Ok(lauf(vault, brett)?
        .filter(|l| !l.fertig || l.ablauf == "lektion")
        .map(|l| l.plan))
}

/// The ID of the plan running on the board, for `plan` at the tutor's questions.
pub fn laufender_plan(vault: &Vault, brett: &str) -> Result<Option<String>> {
    Ok(laufend(vault, brett)?.map(|l| l.plan))
}

/// The mode (`lektion`, `uebung`, `frei`) of the plan running on `brett`, if any.
pub(crate) fn laufender_ablauf(vault: &Vault, brett: &str) -> Result<Option<String>> {
    Ok(laufend(vault, brett)?.map(|l| l.ablauf))
}

/// A lesson ends in its close (test point 9): the core says when, so the skill need not guess.
const ENDE: &str = "Das war der letzte Schritt. Schließ die Lektion jetzt ab: Zusammenfassen \
                    als `brett_block` mit `art` „zusammenfassen“, alle fünf Teile bis zum \
                    Gedankenbild, das geholfen hat; danach `abschluss_festhalten`.";
/// Free mode ends as the skill says: one sentence that it was all (Nachbesserung 2, Kann 1).
const ENDE_FREI: &str = "Das war der letzte Schritt. Sag in einem Satz, dass es das war, und \
                         zeichne nichts Neues.";

/// Formatted „Was hängen blieb“ summary line from the log for closing orders (lesson and exercise).
pub(super) fn haengen_zeile(vault: &Vault, brett: &str) -> Result<String> {
    let Some(h) = haengen_blieb(vault, brett)? else {
        return Ok(String::new());
    };
    let zeile = |l: &[String]| match l {
        [] => "nichts".to_string(),
        _ => l.join("; "),
    };
    // LK3: the goal of the sketch and how the probe went; `abschluss_festhalten` keeps it.
    let ziel = match (ziel_stand(vault, brett)?, skizzen_ziel(vault, brett)?) {
        (Some(st), Some(z)) => format!(
            " Ziel der Lektion „{z}“: {}.",
            match st {
                "allein" => "erreicht, die Probe allein geschafft",
                "mit_hilfe" => "mit Hilfe erreicht",
                _ => "noch nicht erreicht",
            }
        ),
        _ => String::new(),
    };
    // NO8: per fixed tile what it cost, from the log.
    let kacheln = gang::zeilen(&gang::stand(vault, brett)?);
    let ziel = match kacheln.is_empty() {
        true => ziel,
        false => format!("{ziel} Je Kachel: {}.", kacheln.join("; ")),
    };
    Ok(format!(
        "\nWas hängen blieb, aus seinen Antworten gerechnet (so hält es \
         `abschluss_festhalten` fest; für `teil` `falsch` nur was hier unter Mit Hilfe oder \
         Noch offen steht, sonst nichts — keine erfundenen Fallen): Allein: {}. Mit Hilfe: {}. \
         Noch offen: {}.{ziel}",
        zeile(&h.allein),
        zeile(&h.mit_hilfe),
        zeile(&h.offen)
    ))
}

/// The goal line of the lesson's sketch on `brett`, if it has one.
fn skizzen_ziel(vault: &Vault, brett: &str) -> Result<Option<String>> {
    Ok(lauf(vault, brett)?
        .and_then(|l| l.skizze)
        .map(|k| k.ziel)
        .filter(|z| !z.is_empty()))
}

fn schluss(vault: &Vault, brett: &str, l: &Lauf) -> Result<String> {
    if l.ablauf == "frei" {
        return Ok(ENDE_FREI.into());
    }
    // FL7a (#2119): take up the exact explanation task announced before tile 1 as Feynman check;
    // otherwise fall back to the sketch's probe (LK2). Summed up only after his answer.
    let probe = if let Some(ea) = l.skizze.as_ref().and_then(|k| k.erklaer_auftrag.as_deref()) {
        format!(
            "Stell vorher genau den angekündigten Erklär-Auftrag als Feynman-Check an ihn \
             (`frage_offen` mit `form` „feynman“ und `probe` true): „{ea}“. Zusammengefasst \
             wird erst nach seiner Erklärung. "
        )
    } else {
        l.skizze
            .as_ref()
            .and_then(|k| k.probe.as_deref())
            .map_or(String::new(), |p| {
                format!(
                    "Stell vorher die Probe der Lehrskizze als eine Frage an ihn (`frage_stellen` mit \
                     `form` „probe“ oder `frage_offen` mit `probe` true): „{p}“. Zusammengefasst \
                     wird erst nach seiner Antwort. "
                )
            })
    };
    Ok(format!("{probe}{ENDE}{}", haengen_zeile(vault, brett)?))
}

/// Text for the `falsch` („Das lief falsch“) tile of a `zusammenfassen` block, computed purely
/// from the log (`haengen_blieb`: `mit_hilfe` + `offen`), never from the model (Z4-K, test point
/// 37). Fits [`super::platz::MAX_MERKSATZ`]. `None` without a lesson or exercise on `brett`.
pub fn lief_falsch_text(vault: &Vault, brett: &str) -> Result<Option<String>> {
    let Some(h) = haengen_blieb(vault, brett)? else {
        return Ok(None);
    };
    let punkte: Vec<&str> = h
        .mit_hilfe
        .iter()
        .chain(h.offen.iter())
        .map(String::as_str)
        .collect();
    if punkte.is_empty() {
        return Ok(Some("Nichts — alles allein geschafft.".to_string()));
    }
    let voll = punkte.join(" · ");
    let max = super::platz::MAX_MERKSATZ;
    let text = if voll.chars().count() <= max {
        voll
    } else {
        let mut s: String = voll.chars().take(max - 1).collect();
        s.push('…');
        s
    };
    Ok(Some(text))
}

/// Code before AI (Z4-K, test point 37): in a `zusammenfassen` block, overwrites both the spoken
/// `satz` of every `teil: falsch` step and the `text` of its tile (whether laid via `brett_lege`
/// or updated via `brett_aendere`) with [`lief_falsch_text`] from the log.
pub fn ersetze_falsch(
    vault: &Vault,
    brett: &str,
    block: &mut Block,
    ereignisse: &mut [Map<String, Value>],
) -> Result<()> {
    if block.art != Some(super::arten::ErklaerArt::Zusammenfassen) {
        return Ok(());
    }
    let Some(falsch_text) = lief_falsch_text(vault, brett)? else {
        return Ok(());
    };
    let mut falsch_ids = Vec::new();
    for s in &mut block.schritte {
        if s.teil.as_deref() == Some("falsch") {
            s.satz = Some(falsch_text.clone());
            falsch_ids.push(s.kachel.clone());
        }
    }
    if falsch_ids.is_empty() {
        return Ok(());
    }
    for ev in ereignisse {
        match ev.get("art").and_then(Value::as_str) {
            Some("brett_lege") => {
                let Some(el) = ev.get_mut("element").and_then(Value::as_object_mut) else {
                    continue;
                };
                let passt = el
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|k| falsch_ids.iter().any(|id| id == k))
                    && matches!(
                        el.get("art").and_then(Value::as_str),
                        Some("text" | "kasten")
                    );
                if passt {
                    el.insert("text".into(), Value::String(falsch_text.clone()));
                }
            }
            Some("brett_aendere") => {
                let passt = ev
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|k| falsch_ids.iter().any(|id| id == k));
                if passt {
                    if let Some(felder) = ev.get_mut("felder").and_then(Value::as_object_mut) {
                        if felder.contains_key("text") {
                            felder.insert("text".into(), Value::String(falsch_text.clone()));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    Ok(())
}

/// The three lists of „Was hängen blieb“ (Z2b-K, Z-E4).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct HaengenBlieb {
    pub allein: Vec<String>,
    pub mit_hilfe: Vec<String>,
    pub offen: Vec<String>,
}

/// How well he knew one question (Z2b-K), the same for the lists of „Was hängen blieb“ and LK3.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Stufe {
    Allein,
    MitHilfe,
    Offen,
}

fn log_zu<'a>(
    log: &'a [Map<String, Value>],
    art: &str,
    frage: Option<&Value>,
) -> impl Iterator<Item = &'a Map<String, Value>> {
    let (art, frage) = (art.to_string(), frage.cloned());
    log.iter().filter(move |e| {
        e.get("art").and_then(Value::as_str) == Some(art.as_str())
            && e.get("frage") == frage.as_ref()
    })
}

/// A multiple-choice question: right at the first try `allein`, right later `mit_hilfe`.
fn stufe_wahl(log: &[Map<String, Value>], frage: &Map<String, Value>) -> Stufe {
    let erst = log_zu(log, "wb_frage_beantwortet", frage.get("frage"))
        .position(|a| a.get("richtig") == Some(&json!(true)));
    match erst {
        Some(0) => Stufe::Allein,
        Some(_) => Stufe::MitHilfe,
        None => Stufe::Offen,
    }
}

/// An open question by its judgements: all `allein`, any `nachfrage` `mit_hilfe`, any
/// `korrigiert` or none `offen`.
fn stufe_offen(log: &[Map<String, Value>], frage: &Map<String, Value>) -> Stufe {
    let urteile: Vec<&str> = log_zu(log, "wb_frage_bewertet", frage.get("frage"))
        .filter_map(|b| b.get("urteil")?.as_str())
        .collect();
    if urteile.is_empty() || urteile.contains(&"korrigiert") {
        Stufe::Offen
    } else if urteile.contains(&"nachfrage") {
        Stufe::MitHilfe
    } else {
        Stufe::Allein
    }
}

/// LK3: how he did the probe of the lesson's sketch on `brett`: `allein`, `mit_hilfe` or `offen`,
/// computed from the log, never stored. `None` without a lesson, a sketch or a probe question
/// asked yet (`form` „probe“ at `frage_stellen`, `probe` at `frage_offen`); the last one counts.
pub fn ziel_stand(vault: &Vault, brett: &str) -> Result<Option<&'static str>> {
    let Some(l) = lauf(vault, brett)?.filter(|l| l.ablauf != "frei" && l.skizze.is_some()) else {
        return Ok(None);
    };
    let log = protokoll::lesen(vault, Some(brett))?;
    let probe = log.iter().rev().find(|e| {
        e.get("plan") == Some(&json!(l.plan))
            && match e.get("art").and_then(Value::as_str) {
                Some("wb_frage") => e.get("form") == Some(&json!("probe")),
                Some("wb_frage_offen") => e.get("probe") == Some(&json!(true)),
                _ => false,
            }
    });
    Ok(probe.map(|p| {
        let stufe = if p.get("art") == Some(&json!("wb_frage")) {
            stufe_wahl(&log, p)
        } else {
            stufe_offen(&log, p)
        };
        match stufe {
            Stufe::Allein => "allein",
            Stufe::MitHilfe => "mit_hilfe",
            Stufe::Offen => "offen",
        }
    }))
}

/// KW9b: the tile the probe of the lesson's sketch was about, for `wb_abschluss`: the one a probe
/// question points to (`nachsehen.kachel` at `frage_stellen`, `kachel` at `frage_offen`); the last
/// probe question that names one counts. `None` without a lesson, a sketch or such a question.
pub fn probe_kachel(vault: &Vault, brett: &str) -> Result<Option<String>> {
    let Some(l) = lauf(vault, brett)?.filter(|l| l.ablauf != "frei" && l.skizze.is_some()) else {
        return Ok(None);
    };
    let log = protokoll::lesen(vault, Some(brett))?;
    Ok(log.iter().rev().find_map(|e| {
        if e.get("plan") != Some(&json!(l.plan)) {
            return None;
        }
        let kachel = match e.get("art").and_then(Value::as_str) {
            Some("wb_frage") if e.get("form") == Some(&json!("probe")) => {
                e.get("nachsehen")?.get("kachel")
            }
            Some("wb_frage_offen") if e.get("probe") == Some(&json!(true)) => e.get("kachel"),
            _ => None,
        };
        kachel?.as_str().map(str::to_string)
    }))
}

/// What stuck in the lesson or exercise on `brett`, computed from his answers in the log since
/// its `wb_plan`, never from the tutor's memory (Z2: over the API he saw none of 24 answers).
/// A question (not those at the start) right at the first try is `allein`, right later
/// `mit_hilfe`, never right `offen`; an open question by its judgements: all `allein`, any
/// `nachfrage` `mit_hilfe`, any `korrigiert` or none `offen`; a part of an exercise without help
/// or theory and with his start judged `allein` (or none logged) `allein`, else `mit_hilfe`. `None` without a lesson or exercise.
pub fn haengen_blieb(vault: &Vault, brett: &str) -> Result<Option<HaengenBlieb>> {
    let Some(l) = lauf(vault, brett)?.filter(|l| l.ablauf != "frei") else {
        return Ok(None);
    };
    let log = protokoll::lesen(vault, Some(brett))?;
    fn art(e: &Map<String, Value>) -> &str {
        e.get("art").and_then(Value::as_str).unwrap_or_default()
    }
    let ab = log
        .iter()
        .position(|e| art(e) == "wb_plan" && e.get("plan") == Some(&json!(l.plan)))
        .unwrap_or(0);
    let log = &log[ab..];
    let mut h = HaengenBlieb::default();
    // Questions he asks on after the end carry no plan and are not the lesson's (#677, S2).
    for e in log.iter().filter(|e| e.get("plan") == Some(&json!(l.plan))) {
        let text = e.get("text").and_then(Value::as_str).unwrap_or_default();
        let (liste, text) = match art(e) {
            "wb_frage" if e.get("form") != Some(&json!("einstieg")) => {
                let liste = match stufe_wahl(log, e) {
                    Stufe::Allein => &mut h.allein,
                    Stufe::MitHilfe => &mut h.mit_hilfe,
                    Stufe::Offen => &mut h.offen,
                };
                (liste, text.to_string())
            }
            "wb_frage_offen" => {
                let liste = match stufe_offen(log, e) {
                    Stufe::Allein => &mut h.allein,
                    Stufe::MitHilfe => &mut h.mit_hilfe,
                    Stufe::Offen => &mut h.offen,
                };
                (liste, text.to_string())
            }
            "wb_teilaufgabe" => {
                let zahl = |k: &str| e.get(k).and_then(Value::as_u64).map(|n| n as usize);
                let Some(aufgabe) = zahl("schritt").and_then(|s| l.schritte.get(s)) else {
                    continue;
                };
                let name = match zahl("teil").and_then(|t| aufgabe.teile.get(t)) {
                    Some(t) => format!("{}, Teilaufgabe „{t}“", aufgabe.titel),
                    None => aufgabe.titel.clone(),
                };
                // Skipped or only shown counts as guided (#717); logs before 0.8 carry no `wb_ansatz`.
                let ansatz = log.iter().rev().find(|a| {
                    art(a) == "wb_ansatz"
                        && ["plan", "schritt", "teil"]
                            .iter()
                            .all(|k| a.get(*k) == e.get(*k))
                });
                let allein = zahl("hilfe") == Some(0)
                    && e.get("theorie") != Some(&json!(true))
                    && ansatz.is_none_or(|a| a.get("urteil") == Some(&json!("allein")));
                (
                    if allein {
                        &mut h.allein
                    } else {
                        &mut h.mit_hilfe
                    },
                    name,
                )
            }
            _ => continue,
        };
        // The line `wb_abschluss` takes at most this many, each one line of up to `MAX_SATZ`.
        let text: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
        let text: String = text.chars().take(super::MAX_SATZ).collect();
        if !text.is_empty() && liste.len() < super::block::MAX_SCHRITTE {
            liste.push(text);
        }
    }
    Ok(Some(h))
}

/// „Weiter“ in a lesson: the first dot after Go, then the next part, else the next step, else
/// `wb_plan_ende`. Back comes the tutor's order for it. Refused where no plan runs.
pub fn weiter(vault: &Vault, brett: &str, jetzt: DateTime<FixedOffset>) -> Result<String> {
    let Some(l) = laufend(vault, brett)? else {
        return Err(abgelehnt("Auf diesem Whiteboard läuft keine Lektion."));
    };
    // An exercise has its own „Weiter“: the next line, the next part only once one is solved.
    if l.ablauf == "uebung" {
        return super::uebung::weiter(vault, brett, jetzt);
    }
    let Some((s, t)) = naechster(&l) else {
        let ende = json!({"art": "wb_plan_ende", "brett": brett, "plan": l.plan});
        protokoll::schreibe(vault, ende.as_object().cloned().unwrap_or_default(), jetzt)?;
        return schluss(vault, brett, &l);
    };
    // The order first: a dot is only begun once there is an order for it (Runde 2, Kann 1).
    let mut a = auftrag(vault, brett, &l, s, t, false)?;
    let quelle = mit_skriptum(vault, brett, &l, s, t, &mut a, jetzt)?;
    let mut e = json!({"art": "wb_schritt", "brett": brett, "plan": l.plan, "schritt": s});
    if let Some(t) = t {
        e["teil"] = t.into();
    }
    if let Some(q) = quelle {
        e["quelle"] = json!(q);
    }
    protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(a)
}

/// Target of a speculative background prefetch for the next „Weiter“ click (Karte 3358).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PrefetchZiel {
    /// Lesson or free-plan step `(schritt, teil)`.
    LektionSchritt { schritt: usize, teil: Option<usize> },
    /// Exercise next part `(schritt, teil)`.
    UebungPunkt { schritt: usize, teil: Option<usize> },
    /// Exercise next calculation line within `(schritt, teil)`.
    UebungZeile {
        schritt: usize,
        teil: Option<usize>,
        zeile_nr: usize,
    },
    /// Exercise „Theorie zuerst“ step `nr` within `(schritt, teil)`.
    UebungTheorie {
        schritt: usize,
        teil: Option<usize>,
        nr: usize,
    },
    /// Exercise transition after the last „Theorie zuerst“ step within `(schritt, teil)`.
    UebungNachTheorie { schritt: usize, teil: Option<usize> },
}

/// Write-free preview of the next „Weiter“ order for `brett`, without mutating the board log or
/// stage (Karte 3358). Returns `Ok(None)` when no plan runs, the plan ends on the next click, a
/// prepared `wb_abschnitt` already covers the next step, or an open approach prompt (`ansatz_offen`)
/// waits for learner input.
pub fn naechster_auftrag_vorschau(
    vault: &Vault,
    brett: &str,
) -> Result<Option<(PrefetchZiel, String)>> {
    let Some(l) = laufend(vault, brett)? else {
        return Ok(None);
    };
    if l.ablauf == "uebung" {
        return super::uebung::naechster_auftrag_vorschau(vault, brett);
    }
    let Some((s, t)) = naechster(&l) else {
        return Ok(None);
    };
    let log = protokoll::lesen(vault, Some(brett))?;
    if hat_vorbereiteten_abschnitt(vault, &l, &log, s)? {
        return Ok(None);
    }
    let mut a = auftrag(vault, brett, &l, s, t, false)?;
    mit_skriptum_vorschau(
        vault,
        brett,
        &l,
        s,
        t,
        &mut a,
        chrono::Local::now().fixed_offset(),
    )?;
    Ok(Some((
        PrefetchZiel::LektionSchritt {
            schritt: s,
            teil: t,
        },
        a,
    )))
}

/// Read-only counterpart of [`mit_skriptum`]: appends the same script hint to `auftrag` without
/// touching the stage (`zeige_gerahmt`).
fn mit_skriptum_vorschau(
    vault: &Vault,
    brett: &str,
    l: &Lauf,
    s: usize,
    t: Option<usize>,
    auftrag: &mut String,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let zu = zuletzt_gezeigt(vault, brett, &l.plan)?.is_some()
        && buehne::zustand_frisch(vault, jetzt).is_some_and(|z| z.pdf.is_none());
    if zu {
        for id in l.quellen.iter().filter_map(quelle_ort) {
            if let Some((pfad, _)) = datei_von(vault, id)? {
                *auftrag = auftrag.replace(&zeige_pdf(&pfad), "");
            }
        }
        auftrag.push_str(
            "\nDie PDF hat er geschlossen: die Lektion läuft ohne sie weiter, die Kachel trägt \
             alles selbst. Öffne sie mit `zeige_pdf` nur, wenn eine Stelle oder Abbildung daraus \
             wirklich hilft.",
        );
        return Ok(());
    }
    let Some((pfad, q, zeile)) = stelle(vault, brett, l, s, t)? else {
        if let Some((pfad, seite)) = zuletzt_gezeigt(vault, brett, &l.plan)? {
            let name = dateiname(&pfad);
            *auftrag = auftrag.replace(&zeige_pdf(&pfad), "");
            auftrag.push_str(&format!(
                "\nRechts bleibt {name} auf Seite {seite}; dafür kein `zeige_pdf`."
            ));
        }
        return Ok(());
    };
    let name = dateiname(&pfad);
    let rahmen = if zeile.is_some() {
        ", die Stelle eingerahmt"
    } else {
        ""
    };
    *auftrag = auftrag.replace(&zeige_pdf(&pfad), "");
    auftrag.push_str(&format!(
        "\nRechts steht {name} schon auf Seite {}{rahmen}; dafür kein `zeige_pdf`.",
        q.seite.unwrap_or(1)
    ));
    Ok(())
}

/// The script goes along by itself (test point 4; Z2: the tutor opened it late or on the wrong
/// page): the place of the dot ([`stelle`]) goes to the stage, its line framed, and the order
/// says so. Back comes the place for `wb_schritt`. A stage that cannot show it costs nothing.
fn mit_skriptum(
    vault: &Vault,
    brett: &str,
    l: &Lauf,
    s: usize,
    t: Option<usize>,
    auftrag: &mut String,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<Quelle>> {
    // T6k: he closed the script after it was shown; the lesson goes on without it and it does not
    // come back by itself. A state that is old or missing says nothing, so then it goes along.
    let zu = zuletzt_gezeigt(vault, brett, &l.plan)?.is_some()
        && buehne::zustand_frisch(vault, jetzt).is_some_and(|z| z.pdf.is_none());
    if zu {
        for id in l.quellen.iter().filter_map(quelle_ort) {
            if let Some((pfad, _)) = datei_von(vault, id)? {
                *auftrag = auftrag.replace(&zeige_pdf(&pfad), "");
            }
        }
        auftrag.push_str(
            "\nDie PDF hat er geschlossen: die Lektion läuft ohne sie weiter, die Kachel trägt \
             alles selbst. Öffne sie mit `zeige_pdf` nur, wenn eine Stelle oder Abbildung daraus \
             wirklich hilft.",
        );
    }
    let Some((pfad, q, zeile)) = stelle(vault, brett, l, s, t)? else {
        if zu {
            return Ok(None);
        }
        // Never back, never beyond (Z2b-K, test point 4: the tutor opened pages 38, then 4): where
        // no read page fits, the script stays where an earlier dot left it.
        if let Some((pfad, seite)) = zuletzt_gezeigt(vault, brett, &l.plan)? {
            let name = dateiname(&pfad);
            *auftrag = auftrag.replace(&zeige_pdf(&pfad), "");
            auftrag.push_str(&format!(
                "\nRechts bleibt {name} auf Seite {seite}; dafür kein `zeige_pdf`."
            ));
        }
        return Ok(None);
    };
    if zu {
        return Ok(Some(q));
    }
    if let Some(gerahmt) = zeige_gerahmt(vault, &pfad, q.seite, zeile) {
        let name = dateiname(&pfad);
        let rahmen = if gerahmt {
            ", die Stelle eingerahmt"
        } else {
            ""
        };
        *auftrag = auftrag.replace(&zeige_pdf(&pfad), "");
        auftrag.push_str(&format!(
            "\nRechts steht {name} schon auf Seite {}{rahmen}; dafür kein `zeige_pdf`.",
            q.seite.unwrap_or(1)
        ));
    }
    Ok(Some(q))
}

/// Where the script has this dot (test point 4): of the first PDF among the sources, the page
/// whose text fits the step's title and part best, not before the page of the dot before, and
/// on it the line that fits best, to be framed. `None` without a PDF, without its text, or where
/// no page fits: a guessed page would be shown, claimed and logged for good (zweite Prüfung,
/// Muss 1); then the tutor opens the script himself. Back come its path, the place and the line.
fn stelle(
    vault: &Vault,
    brett: &str,
    l: &Lauf,
    s: usize,
    t: Option<usize>,
) -> Result<Option<(String, Quelle, Option<String>)>> {
    let mut pdf = None;
    for q in &l.quellen {
        let Some(id) = quelle_ort(q) else {
            continue;
        };
        if let Some((pfad, _)) =
            datei_von(vault, id)?.filter(|(p, _)| p.to_lowercase().ends_with(".pdf"))
        {
            pdf = Some((q, pfad));
            break;
        }
    }
    let Some((q, pfad)) = pdf else {
        return Ok(None);
    };
    let schritt = &l.schritte[s];
    let gesucht = woerter(&match t {
        Some(t) => format!("{} {}", schritt.titel, schritt.teile[t]),
        None => schritt.titel.clone(),
    });
    // Never back: from the page of the last dot that had one.
    let ab = zuletzt_gezeigt(vault, brett, &l.plan)?.map_or(1, |(_, s)| u64::from(s));
    // Kept back as an exam after Go: the lesson goes on without its pages.
    let Some(seiten) = pdftext::aktuell(vault, &pfad).ok().flatten() else {
        return Ok(None);
    };
    // Only the pages read when preparing (Z2b-K, test point 4: read were 15 and 19 to 23, shown
    // came 24 and 38); a script none of whose pages fit „Was daraus?“ is searched whole.
    let budget = MAX_KONTEXT_ZEICHEN / l.quellen.len().max(1);
    let labels = pdftext::lesen(vault, &pfad)
        .ok()
        .flatten()
        .map_or_else(Vec::new, |(k, _)| k.labels);
    let abschnitt = q.abschnitt.as_deref().unwrap_or_default();
    let gelesen: Vec<u32> = match seiten::bereiche_aus(abschnitt) {
        Some(b) => seiten::in_bereichen(&seiten, &b, budget),
        None => seiten::waehle(&seiten, &labels, abschnitt, budget),
    }
    .seiten
    .iter()
    .map(|x| x.seite)
    .collect();
    let Some((_, x)) = erste_beste(
        seiten
            .iter()
            .filter(|x| u64::from(x.seite) >= ab)
            .filter(|x| gelesen.is_empty() || gelesen.contains(&x.seite))
            .map(|x| (anteil(&gesucht, &x.text), x))
            .filter(|(a, _)| *a >= MIN_ANTEIL),
    ) else {
        return Ok(None);
    };
    let zeile = beste_zeile(&gesucht, &x.text);
    Ok(Some((
        pfad,
        Quelle {
            datei: q.datei.clone(),
            pdf: q.pdf.clone(),
            seite: Some(x.seite),
            abschnitt: q.abschnitt.clone(),
            bereich: q.bereich.filter(|_| q.seite == Some(x.seite)),
        },
        zeile,
    )))
}

// The first of the best: a later page with the same words is a later step's.
fn erste_beste<T>(v: impl Iterator<Item = (f64, T)>) -> Option<(f64, T)> {
    v.fold(None, |b, (a, x)| match b {
        Some((ba, _)) if ba >= a => b,
        _ => Some((a, x)),
    })
}

/// The line of a page that fits the words best and is short enough to be framed.
pub(super) fn beste_zeile(gesucht: &[String], text: &str) -> Option<String> {
    erste_beste(
        text.lines()
            .map(str::trim)
            .filter(|z| (1..=MAX_RAHMEN).contains(&z.chars().count()))
            .map(|z| (anteil(gesucht, z), z))
            .filter(|(a, _)| *a > 0.0),
    )
    .map(|(_, z)| z.to_string())
}

/// Sends the page to the stage, `zeile` framed if the stage can; a frame it cannot draw falls
/// back to the bare page. Back comes whether a line is framed, `None` if nothing was shown:
/// „eingerahmt“ only where a line is framed (zweite Prüfung, Muss 1).
pub(super) fn zeige_gerahmt(
    vault: &Vault,
    pfad: &str,
    seite: Option<u32>,
    zeile: Option<String>,
) -> Option<bool> {
    let markiere = zeile.map(|text| Markierung {
        text: Some(text),
        ..Markierung::default()
    });
    let (b, gerahmt) = match buehne::pdf(vault, pfad, seite, markiere.clone()) {
        Ok(b) => (b, markiere.is_some()),
        Err(_) => (buehne::pdf(vault, pfad, seite, None).ok()?, false),
    };
    buehne::senden(vault, &b, None).ok().map(|_| gerahmt)
}

/// The PDF and page of the last dot of `plan` that had one in the script.
fn zuletzt_gezeigt(vault: &Vault, brett: &str, plan: &str) -> Result<Option<(String, u32)>> {
    let log = protokoll::lesen(vault, Some(brett))?;
    let Some(q) = log
        .iter()
        .rev()
        .filter(|e| {
            e.get("art") == Some(&json!("wb_schritt")) && e.get("plan") == Some(&json!(plan))
        })
        .find_map(|e| serde_json::from_value::<Quelle>(e.get("quelle")?.clone()).ok())
    else {
        return Ok(None);
    };
    let (Some(id), Some(seite)) = (quelle_ort(&q), q.seite) else {
        return Ok(None);
    };
    Ok(datei_von(vault, id)?.map(|(pfad, _)| (pfad, seite)))
}

/// Characters of the line framed in the script; a mark has at most 300 (`buehne`).
pub(super) const MAX_RAHMEN: usize = 200;

/// The place in the script of the dot the plan is at, as `wb_schritt` has it.
fn stelle_zuletzt(vault: &Vault, brett: &str, plan: &str) -> Result<Option<Quelle>> {
    Ok(protokoll::lesen(vault, Some(brett))?
        .iter()
        .rev()
        .find(|e| e.get("art") == Some(&json!("wb_schritt")) && e.get("plan") == Some(&json!(plan)))
        .and_then(|e| serde_json::from_value(e.get("quelle")?.clone()).ok()))
}

/// What a block of a running lesson leaves out comes from the lesson (Z2, Z-E8; test point 50):
/// its precision from the style chosen, its source from the place of the dot in the script. In
/// a lesson it refuses a block without a kind that shows a tile no block showed (Z2b-K, 5).
pub fn ergaenze_block(vault: &Vault, brett: &str, b: &mut Block) -> Result<()> {
    let Some(l) = laufend(vault, brett)? else {
        return Ok(());
    };
    // Z2b-K, test point 5 (subscription: 3 of 12 blocks without a kind, `frei` or tiles laid
    // with `brett_lege` first): in a lesson a block showing a tile no block showed names its kind.
    // KW4: not the answer to his question in between, which lies beside the lesson.
    if l.ablauf == "lektion" && b.art.is_none() && !nur_zeigen(vault, brett)? {
        let log = protokoll::lesen(vault, Some(brett))?;
        let gezeigt = |k: &str| {
            log.iter()
                .filter(|e| e.get("art") == Some(&json!("wb_block")))
                .any(|e| {
                    let liste = |f: &str| e.get(f).and_then(Value::as_array).cloned();
                    liste("kacheln").into_iter().flatten().any(|x| x == k)
                        || liste("schritte")
                            .into_iter()
                            .flatten()
                            .any(|s| s.get("kachel") == Some(&json!(k)))
                })
        };
        let mut kacheln = b.kacheln.iter().chain(b.schritte.iter().map(|s| &s.kachel));
        if let Some(k) = kacheln.find(|k| !gezeigt(k)) {
            return Err(abgelehnt(format!(
                "In einer Lektion erklärt jeder Block mit einer Art aus dem Katalog, `frei` geht \
                 hier nicht: Die Kachel {k} zeigt noch kein Block. Nenn `block.art` und je \
                 Schritt den `teil`."
            )));
        }
    }
    if b.genauigkeit.is_none() {
        b.genauigkeit = l.stil.map(|s| s.genauigkeit);
    }
    if b.quelle.is_none() {
        b.quelle = stelle_zuletzt(vault, brett, &l.plan)?.or_else(|| {
            (l.ablauf == "uebung")
                .then(|| l.quellen.first().cloned())
                .flatten()
        });
    }
    Ok(())
}

/// What the tutor reads with a question in between in a lesson (test point 8).
pub const ZWISCHENFRAGE: &str =
    "Zwischenfrage mitten in der Lektion: Antworte sofort kurz im Chat. \
     Reicht ein Satz, zeig nur auf das, was liegt (`brett_block` ohne `elemente`, Schritte mit \
     `kachel` und `zeiger`). Braucht die Antwort mehr, bestell genau eine neue Kachel mit \
     `kachel_auftrag`: Ein zweiter Aufruf baut sie, das Programm legt sie neben die Hauptkachel, \
     blau, verbunden und mit Nummer, seine Frage steht darüber. Du wartest nicht darauf, \
     antwortest in Worten und zeigst auf Vorhandenes. Keine Kontrollfrage. Ein Satz aus dem \
     Skriptum oder eine Aufgabe, die er erklärt, kommt nie daneben, sondern in die Lektion. \
     Bittet er, eine Kachel anders zu zeichnen: `kachel_auftrag` mit `kachel`, ebenfalls ohne zu \
     warten. Die Lektion geht danach mit seinem Weiter am selben Punkt weiter.\n";

/// Deterministic return anchor for a side-branch question in a running lesson (DID-02).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SeitenastKontext {
    pub plan_id: String,
    pub titel: String,
    pub schritt_nr: usize,
    pub gesamt: usize,
    pub abschnitt_punkt: Option<usize>,
    pub drehbuch_zeile: Option<usize>,
    pub prof_notation_behalten: bool,
}

/// Deterministic return anchor for a side-branch question in a running non-exercise lesson:
/// current step (`1..=gesamt`), its title, optional prepared section / script line, and whether
/// the lesson keeps the script's notation. `None` outside a running lesson or before step 1.
pub fn seitenast_anker(
    vault: &Vault,
    brett: &str,
    abschnitt_punkt: Option<usize>,
    drehbuch_zeile: Option<usize>,
) -> Result<Option<SeitenastKontext>> {
    let Some(l) = laufend(vault, brett)?.filter(|l| l.ablauf != "uebung") else {
        return Ok(None);
    };
    let Some((schritt, teil)) = l.bei else {
        return Ok(None);
    };
    let Some(s) = l.schritte.get(schritt) else {
        return Ok(None);
    };
    let titel = teil
        .and_then(|t| s.teile.get(t))
        .map(|t| format!("{} – {t}", s.titel))
        .unwrap_or_else(|| s.titel.clone());
    let abschnitt_punkt = match abschnitt_punkt {
        Some(p) => Some(p),
        None => {
            let log = protokoll::lesen(vault, Some(brett))?;
            hat_vorbereiteten_abschnitt(vault, &l, &log, schritt)?.then_some(schritt)
        }
    };
    Ok(Some(SeitenastKontext {
        plan_id: l.plan,
        titel,
        schritt_nr: schritt + 1,
        gesamt: l.schritte.len(),
        abschnitt_punkt,
        drehbuch_zeile,
        prof_notation_behalten: l.stil.is_none_or(|st| st.naehe == Naehe::Genau),
    }))
}

/// Formats [`ZWISCHENFRAGE`] with the concrete return anchor of `anker`.
pub fn zwischenfrage_mit_anker(anker: &SeitenastKontext) -> String {
    let naechster = if anker.schritt_nr < anker.gesamt {
        format!(", kein Vorwegnehmen von Schritt {}", anker.schritt_nr + 1)
    } else {
        String::new()
    };
    let notation = if anker.prof_notation_behalten {
        " Behalte die Notation aus dem Skriptum bei."
    } else {
        ""
    };
    format!(
        "{ZWISCHENFRAGE}Danach springen wir zurück zu Schritt {}/{} ({}). \
         Keine Kontrollfrage{naechster}.{notation}\n",
        anker.schritt_nr, anker.gesamt, anker.titel,
    )
}

/// True when step `schritt` of `l` has an active prepared `Erklaer` section (`wb_abschnitt`),
/// either via `wb_abspiel` (within `bis`) or directly under `l.plan`.
fn hat_vorbereiteten_abschnitt(
    vault: &Vault,
    l: &Lauf,
    log: &[Map<String, Value>],
    schritt: usize,
) -> Result<bool> {
    if let Some(ab) = log.iter().rev().find(|e| {
        e.get("art").and_then(Value::as_str) == Some("wb_abspiel")
            && e.get("plan").and_then(Value::as_str) == Some(l.plan.as_str())
    }) {
        let bis = ab.get("bis").and_then(Value::as_u64).map(|b| b as usize);
        if bis.is_some_and(|b| schritt >= b) {
            return Ok(false);
        }
        if let Some(vorb) = ab.get("abschnitte").and_then(Value::as_str) {
            if crate::erklaer::abschnitte(vault, vorb)?
                .iter()
                .any(|a| a.punkt == schritt)
            {
                return Ok(true);
            }
        }
    }
    Ok(crate::erklaer::abschnitte(vault, &l.plan)?
        .iter()
        .any(|a| a.punkt == schritt))
}

/// True when a standalone tile (`brett_lege`, not part of a `wb_block`) was laid on `brett`
/// during the active step of `l`.
fn hat_gelegte_kachel_im_punkt(
    vault: &Vault,
    brett: &str,
    l: &Lauf,
    log: &[Map<String, Value>],
) -> Result<bool> {
    let Some(pos) = log.iter().rposition(|e| {
        e.get("art").and_then(Value::as_str) == Some("wb_schritt")
            && e.get("plan").and_then(Value::as_str) == Some(l.plan.as_str())
    }) else {
        return Ok(false);
    };
    let Some(seit) = log[pos]
        .get("t")
        .and_then(Value::as_str)
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
    else {
        return Ok(false);
    };
    let mut block_kacheln = std::collections::HashSet::new();
    for e in log {
        if e.get("art").and_then(Value::as_str) != Some("wb_block") {
            continue;
        }
        for k in e
            .get("kacheln")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            block_kacheln.insert(k);
        }
        for k in e
            .get("schritte")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|s| s.get("kachel").and_then(Value::as_str))
        {
            block_kacheln.insert(k);
        }
    }
    Ok(gelegt(vault, brett)?
        .iter()
        .any(|(t, id)| *t >= seit && !block_kacheln.contains(id.as_str())))
}

/// True when the active step of a running lesson already has prepared content (`wb_abschnitt`)
/// or a tile laid via `brett_lege`, even without a `wb_block`.
fn punkt_hat_vorbereiteten_inhalt(
    vault: &Vault,
    brett: &str,
    log: &[Map<String, Value>],
) -> Result<bool> {
    let Some(l) = laufend(vault, brett)?.filter(|l| l.ablauf != "uebung") else {
        return Ok(false);
    };
    let Some((schritt, _)) = l.bei else {
        return Ok(false);
    };
    Ok(hat_vorbereiteten_abschnitt(vault, &l, log, schritt)?
        || hat_gelegte_kachel_im_punkt(vault, brett, &l, log)?)
}

/// A question he types while a lesson runs is one in between (test point 8). Not in an exercise
/// (the theory he asks for there is a block, test point 35), not while an open question waits
/// for his answer (after „Was wäre wenn“ the tutor draws the consequence), and not while a
/// question slip has un-ticked questions (an empty slip does not block).
pub fn zwischenfrage_moeglich(vault: &Vault, brett: &str) -> Result<bool> {
    let hat_offene_fragen = super::zettel::stand(vault, brett)?.is_some_and(|s| {
        s.offen
            && s.zettelart == protokoll::ZettelArt::Frage
            && s.eintraege.iter().any(|e| !e.abgehakt)
    });
    Ok(laufend(vault, brett)?.is_some_and(|l| l.ablauf != "uebung")
        && protokoll::offene_frage(vault, brett)?.is_none()
        && !hat_offene_fragen)
}

/// [`zwischenfrage_moeglich`], and his question is the last thing: `wb_unterbrochen` after a
/// `wb_block` or prepared content (`wb_abschnitt` / `brett_lege`) of the current dot, with no
/// `wb_frage_offen` since. Then the tutor lays no new tile and asks no check question; the next
/// „Weiter“ ends it. A dot without content is not shown yet (its round was cut off), and a form
/// of question he asked for draws its consequence.
pub fn nur_zeigen(vault: &Vault, brett: &str) -> Result<bool> {
    if !zwischenfrage_moeglich(vault, brett)? {
        return Ok(false);
    }
    let log = protokoll::lesen(vault, Some(brett))?;
    let mut gefragt = false;
    for e in log.iter().rev() {
        match e.get("art").and_then(Value::as_str) {
            Some("wb_frage_offen") if !gefragt => return Ok(false),
            Some("wb_unterbrochen") => gefragt = true,
            Some("wb_block") if gefragt => return Ok(true),
            Some("wb_schritt" | "wb_plan") => {
                return if gefragt {
                    punkt_hat_vorbereiteten_inhalt(vault, brett, &log)
                } else {
                    Ok(false)
                };
            }
            _ => {}
        }
    }
    if gefragt {
        punkt_hat_vorbereiteten_inhalt(vault, brett, &log)
    } else {
        Ok(false)
    }
}

/// The main tile of dot `schritt` (KW1: its Erklärkachel, else the first of its first block).
pub(super) fn haupt_des_punkts(
    vault: &Vault,
    brett: &str,
    (schritt, teil): (usize, Option<usize>),
    log: &[Map<String, Value>],
) -> Result<Option<String>> {
    // In a chapter (KW5) the main tile is that of the section, not of the chapter.
    let weg = stand(vault, brett)?.and_then(|st| {
        let s = st.schritte.get(schritt)?;
        teil.and_then(|t| s.teile.get(t))
            .and_then(|t| t.weg.as_ref())
            .or(s.weg.as_ref())?
            .hauptkachel
            .clone()
    });
    Ok(weg.or_else(|| hauptkachel(log)))
}

/// KW6: the step of the running lesson the board is at, `None` without one.
pub(super) fn schritt_jetzt(vault: &Vault, brett: &str) -> Result<Option<usize>> {
    Ok(bei_jetzt(vault, brett)?.map(|(s, _)| s))
}

/// KW14c: step and section (in a chapter) the board is at.
pub(super) fn bei_jetzt(vault: &Vault, brett: &str) -> Result<Option<(usize, Option<usize>)>> {
    Ok(laufend(vault, brett)?.and_then(|l| l.bei))
}

/// KW4: the tile of the current dot everything else lies beside: the first tile of its first block.
pub(super) fn hauptkachel(log: &[Map<String, Value>]) -> Option<String> {
    let seit = log.iter().rposition(|e| {
        matches!(
            e.get("art").and_then(Value::as_str),
            Some("wb_schritt" | "wb_plan")
        )
    })?;
    log[seit..]
        .iter()
        .find(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"))?
        .get("schritte")?
        .as_array()?
        .iter()
        .find_map(|s| s.get("kachel")?.as_str().map(str::to_string))
}

/// The number a side tile at the dot (`schritt`, `teil`) carries as its base: the dot's („2“), in
/// a lesson on chapters (KW5c) the section's, chapter and part („2.1“). Also what the lesson says
/// he is at.
fn kachel_nummer(l: &Lauf, schritt: usize, teil: Option<usize>) -> String {
    let kapitel = l
        .skizze
        .as_ref()
        .is_some_and(|k| super::spalten::hat_kapitel(&k.rollen))
        && l.schritte.get(schritt).is_some_and(|s| !s.teile.is_empty());
    if kapitel {
        format!("{}.{}", schritt + 1, teil.unwrap_or(0) + 1)
    } else {
        (schritt + 1).to_string()
    }
}

/// KW4: the number of the next side tile under `basis` (see [`kachel_nummer`]) of `plan`: the base
/// and a letter (2a, 2.1b), counted over the side tiles that already carry this base; past `z` the
/// letters go on in pairs.
fn neben_nummer(log: &[Map<String, Value>], plan: &str, basis: &str) -> String {
    let schon = log
        .iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_nebenkachel")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
                && e.get("nummer")
                    .and_then(Value::as_str)
                    .and_then(|n| n.strip_prefix(basis))
                    .is_some_and(|r| !r.is_empty() && r.bytes().all(|c| c.is_ascii_lowercase()))
        })
        .count();
    super::spalten::frage_nummer(basis, schon)
}

/// The events to lay a card and the `wb_nebenkachel` to write after them.
type Karte = (Vec<Map<String, Value>>, Map<String, Value>);

/// KW4, point 6: a check question of a running lesson lies as a card beside the tile it asks
/// about (`wb_frage.kachel`), green, joined to it, numbered like the other side tiles. Gives the
/// `brett_lege` and `brett_verbinde` to place and append, and the `wb_nebenkachel` to write after
/// them; `None` for another question, outside a lesson, or when its tile does not lie.
pub fn kontrollkarte(
    vault: &Vault,
    brett: &str,
    frage: &Map<String, Value>,
) -> Result<Option<Karte>> {
    let feld = |k: &str| frage.get(k).and_then(Value::as_str);
    // The tutor is told to name the tile in `nachsehen`, so that is where it usually stands.
    let kachel = feld("kachel").or_else(|| {
        frage
            .get("nachsehen")
            .and_then(|n| n.get("kachel"))
            .and_then(Value::as_str)
    });
    let (Some("kontrollfrage"), Some(kachel), Some(id)) = (feld("form"), kachel, feld("frage"))
    else {
        return Ok(None);
    };
    let Some(l) = laufend(vault, brett)?.filter(|l| l.ablauf != "uebung") else {
        return Ok(None);
    };
    let Some((schritt, teil)) = l.bei else {
        return Ok(None);
    };
    let stand = super::lesen(vault, brett)?;
    if !stand
        .elemente
        .iter()
        .any(|e| e.element.get("id") == Some(&json!(kachel)))
    {
        return Ok(None);
    }
    let karte = Id::new().to_string();
    let n = frage
        .get("optionen")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    // Room for the question and one line per answer; the board moves what is in its way.
    let element = json!({"id": karte, "art": "frage", "frage": id, "farbe": "gruen",
        "text": frage.get("text"), "optionen": frage.get("optionen"), "richtig": frage.get("richtig"),
        "b": 36, "h": 10 + 5 * n, "neben": kachel});
    let lege = json!({"art": "brett_lege", "element": element, "wer": "tutor"});
    let linie = json!({"art": "brett_verbinde", "id": Id::new().to_string(), "von": kachel,
        "nach": karte, "farbe": "gruen", "wer": "tutor"});
    let log = protokoll::lesen(vault, Some(brett))?;
    let neben = json!({"art": "wb_nebenkachel", "brett": brett, "plan": l.plan, "schritt": schritt,
        "kachel": karte, "sorte": "kontrollfrage", "nummer": neben_nummer(&log, &l.plan, &kachel_nummer(&l, schritt, teil)),
        "an": kachel});
    let objekt = |v: Value| v.as_object().cloned().unwrap_or_default();
    Ok(Some((vec![objekt(lege), objekt(linie)], objekt(neben))))
}

/// KW4: a tile the tutor lays while [`nur_zeigen`] answers his question beside the lesson instead
/// of in it. The core, not the tutor, puts it `neben` the main tile, blue, joined to it by a line,
/// and numbers it: the dot's number and a letter (2a, 2b), counted over the side tiles of that
/// step. Changes `ereignisse` (one new tile at most) and gives back the `wb_nebenkachel` to write
/// after them, with his question from the last `wb_unterbrochen`; `None` when this is no side tile.
pub fn nebenkachel(
    vault: &Vault,
    brett: &str,
    ereignisse: &mut Vec<Map<String, Value>>,
) -> Result<Option<Map<String, Value>>> {
    let ist_lege =
        |e: &Map<String, Value>| e.get("art").and_then(Value::as_str) == Some("brett_lege");
    let neu = ereignisse.iter().filter(|e| ist_lege(e)).count();
    if neu == 0 || !nur_zeigen(vault, brett)? {
        return Ok(None);
    }
    if neu > 1 {
        return Err(abgelehnt(
            "Zwischenfrage: höchstens eine neue Kachel; sie kommt neben die Hauptkachel.",
        ));
    }
    lege_neben(vault, brett, ereignisse, "frage", "blau")
}

/// KW9: an old tile the tutor fetches (`kachel_hole`) lies beside the main tile of the current dot
/// like a side tile, `sorte: erinnerung`, sand-coloured and joined by a sand line, numbered with
/// the others (2a, 2b). `ereignisse` holds exactly one new tile; works in a running lesson, not
/// only after a question. `None` when no lesson runs or its dot shows no block yet.
pub fn erinnerung(
    vault: &Vault,
    brett: &str,
    ereignisse: &mut Vec<Map<String, Value>>,
) -> Result<Option<Map<String, Value>>> {
    let neu = ereignisse
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("brett_lege"))
        .count();
    if neu != 1 {
        return Err(abgelehnt("Erinnerung: genau eine Kachel."));
    }
    lege_neben(vault, brett, ereignisse, "erinnerung", "sand")
}

/// Puts the one new tile of `ereignisse` beside the main tile of the current dot (see
/// [`nebenkachel`]) and gives back its `wb_nebenkachel` of this `sorte`.
fn lege_neben(
    vault: &Vault,
    brett: &str,
    ereignisse: &mut Vec<Map<String, Value>>,
    sorte: &str,
    farbe: &str,
) -> Result<Option<Map<String, Value>>> {
    let ist_lege =
        |e: &Map<String, Value>| e.get("art").and_then(Value::as_str) == Some("brett_lege");
    let (Some(l), log) = (
        laufend(vault, brett)?,
        protokoll::lesen(vault, Some(brett))?,
    ) else {
        return Ok(None);
    };
    let Some((schritt, teil)) = l.bei else {
        return Ok(None);
    };
    // The main tile of the way (KW1: its Erklärkachel, else the first of its first block); in a
    // chapter (KW5) that of the section.
    let weg = stand(vault, brett)?.and_then(|st| {
        let s = st.schritte.get(schritt)?;
        let p = teil
            .and_then(|t| s.teile.get(t))
            .and_then(|t| t.weg.as_ref())
            .or(s.weg.as_ref())?;
        p.hauptkachel.clone()
    });
    let Some(haupt) = weg.or_else(|| hauptkachel(&log)) else {
        return Ok(None);
    };
    let art = |e: &Map<String, Value>, a: &str| e.get("art").and_then(Value::as_str) == Some(a);
    // KW5c: in a lesson on chapters the number is the section's, chapter and part (2.1a); else the
    // dot's (2a). The letters count the side tiles that already carry this number.
    let nummer = neben_nummer(&log, &l.plan, &kachel_nummer(&l, schritt, teil));
    // Only his own question stands over a tile; a fetched one has none. KW6: a build lays the tile
    // for the question it was ordered for, not for a later one.
    let text = (sorte == "frage")
        .then(|| {
            super::bau::frage_des_laufenden(&log).or_else(|| {
                log.iter()
                    .rev()
                    .take_while(|e| !art(e, "wb_schritt") && !art(e, "wb_plan"))
                    .find(|e| art(e, "wb_unterbrochen"))
                    .and_then(|e| e.get("text").and_then(Value::as_str))
                    .map(str::to_string)
            })
        })
        .flatten();
    let lege = ereignisse
        .iter_mut()
        .find(|e| ist_lege(e))
        .expect("counted");
    let Some(Value::Object(el)) = lege.get_mut("element") else {
        return Ok(None);
    };
    for k in ["neben", "unter", "an"] {
        el.remove(k);
    }
    el.insert("neben".into(), haupt.clone().into());
    el.insert("farbe".into(), farbe.into());
    let kachel = el
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let mut linie = Map::new();
    linie.insert("art".into(), "brett_verbinde".into());
    linie.insert("id".into(), Id::new().to_string().into());
    linie.insert("von".into(), haupt.clone().into());
    linie.insert("nach".into(), kachel.clone().into());
    linie.insert("farbe".into(), farbe.into());
    linie.insert("wer".into(), "tutor".into());
    ereignisse.push(linie);
    let mut e = Map::new();
    e.insert("art".into(), "wb_nebenkachel".into());
    e.insert("brett".into(), brett.into());
    e.insert("plan".into(), l.plan.into());
    e.insert("schritt".into(), schritt.into());
    e.insert("kachel".into(), kachel.into());
    e.insert("sorte".into(), sorte.into());
    e.insert("nummer".into(), nummer.into());
    e.insert("an".into(), haupt.into());
    if let Some(t) = text {
        e.insert("text".into(), t.into());
    }
    Ok(Some(e))
}

/// The tutor answered a question in between without pointing (Z2b-K, test point 8: over the
/// subscription no pointer): the core points itself, a block of one step with a circle on the
/// tile of the current dot that has most words of his question and the answer, at a tie the one
/// shown last, marked in orange (FW1). Only while [`nur_zeigen`]; back comes the tile, `None` when nothing was written.
pub fn zeige_zwischenfrage(
    vault: &Vault,
    brett: &str,
    worte: &str,
    seit_ms: Option<i64>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<String>> {
    if !nur_zeigen(vault, brett)? {
        return Ok(None);
    }
    // The tiles of the current dot, newest first.
    let mut kacheln: Vec<String> = Vec::new();
    for e in protokoll::lesen(vault, Some(brett))?.iter().rev() {
        match e.get("art").and_then(Value::as_str) {
            Some("wb_schritt" | "wb_plan") => break,
            Some("wb_block") => {
                let schritte = e.get("schritte").and_then(Value::as_array);
                for k in schritte.into_iter().flatten().rev() {
                    if let Some(k) = k.get("kachel").and_then(Value::as_str) {
                        if !kacheln.iter().any(|x| x == k) {
                            kacheln.push(k.to_string());
                        }
                    }
                }
            }
            _ => {}
        }
    }
    let stand = super::lesen(vault, brett)?;
    let gesucht = woerter(worte);
    let beste = kacheln
        .iter()
        .filter_map(|k| {
            let l = stand
                .elemente
                .iter()
                .find(|l| l.element.get("id") == Some(&json!(k)))?;
            Some((
                k,
                anteil(&gesucht, &Value::Object(l.element.clone()).to_string()),
            ))
        })
        .fold(None, |b, (k, a)| match b {
            Some((_, ba)) if ba >= a => b,
            _ => Some((k, a)),
        });
    let Some((kachel, _)) = beste else {
        return Ok(None);
    };
    let stelle = Stelle {
        kachel: kachel.clone(),
        zeile: None,
        marke: None,
        punkt: None,
    };
    let block = Block {
        id: Id::new().to_string(),
        thema: None,
        kacheln: Vec::new(),
        schritte: vec![BlockSchritt {
            kachel: kachel.clone(),
            zeile: None,
            satz: None,
            // FW1: a circle never goes round a whole tile; the tile is marked in orange.
            zeiger: vec![Zeiger {
                art: ZeigerArt::Farbe,
                stelle,
                nach: None,
                farbe: Some(super::Farbe::Orange),
                regler: None,
                wert: None,
            }],
            teil: None,
        }],
        art: None,
        genauigkeit: laufend(vault, brett)?
            .and_then(|l| l.stil.map(|s| s.genauigkeit))
            .or(Some(Genauigkeit::Normal)),
        quelle: None,
        ersetzt: false,
    };
    let mut ev = protokoll::block_ereignis(&block, brett);
    let dauer_ms = seit_ms.map_or(0, |s| (jetzt.timestamp_millis() - s).max(0) as u64);
    ev.insert("dauer_ms".into(), dauer_ms.into());
    protokoll::schreibe(vault, ev, jetzt)?;
    Ok(Some(kachel.clone()))
}

/// The current dot of the lesson has a block or prepared content (`wb_abschnitt` / `brett_lege`)
/// already: only then is a question typed in it one in between (`wb_unterbrochen` once, PR #651,
/// Prüfer 2; DID-02).
pub fn punkt_hat_block(vault: &Vault, brett: &str) -> Result<bool> {
    let log = protokoll::lesen(vault, Some(brett))?;
    for e in log.iter().rev() {
        match e.get("art").and_then(Value::as_str) {
            Some("wb_block") => return Ok(true),
            Some("wb_schritt" | "wb_plan") => {
                return punkt_hat_vorbereiteten_inhalt(vault, brett, &log);
            }
            _ => {}
        }
    }
    punkt_hat_vorbereiteten_inhalt(vault, brett, &log)
}

/// The dot after the current one: the first after Go, then the next part, else the next step;
/// `None` after the last.
pub(super) fn naechster(l: &Lauf) -> Option<(usize, Option<usize>)> {
    let erster = |s: usize| (s, erster_teil(l, s));
    match l.bei {
        None => Some(erster(0)),
        Some((s, Some(t))) if !ganze_kachel(l) && t + 1 < l.schritte[s].teile.len() => {
            Some((s, Some(t + 1)))
        }
        Some((s, _)) if s + 1 < l.schritte.len() => Some(erster(s + 1)),
        Some(_) => None,
    }
}

/// T6k: in a lesson without chapters a step is one big tile, so „Weiter“ lays it whole with all its
/// parts in one order; only a chapter's parts are tiles of their own (KW5c).
pub(super) fn ganze_kachel(l: &Lauf) -> bool {
    l.ablauf == "lektion"
        && !l
            .skizze
            .as_ref()
            .is_some_and(|k| super::spalten::hat_kapitel(&k.rollen))
}

/// The first dot of step `s`: its first part, or the whole step (see [`ganze_kachel`]).
pub(super) fn erster_teil(l: &Lauf, s: usize) -> Option<usize> {
    match ganze_kachel(l) {
        true => None,
        false => l.schritte[s].teile.first().map(|_| 0),
    }
}

/// The order of the dot the lesson is at, again, writing nothing: for a round that failed, so
/// the dot is not skipped (Nachbesserung 1, M2). After the end it is the closing order again.
pub fn nochmal(vault: &Vault, brett: &str) -> Result<String> {
    let Some(l) = lauf(vault, brett)? else {
        return Err(abgelehnt("Auf diesem Whiteboard läuft keine Lektion."));
    };
    if l.ablauf == "uebung" {
        return super::uebung::nochmal(vault, brett);
    }
    if l.fertig {
        return schluss(vault, brett, &l);
    }
    let Some((s, t)) = l.bei else {
        return Err(abgelehnt(
            "Die Lektion hat noch nicht begonnen: erst Weiter.",
        ));
    };
    let mut a = auftrag(vault, brett, &l, s, t, true)?;
    mit_skriptum(
        vault,
        brett,
        &l,
        s,
        t,
        &mut a,
        chrono::Local::now().fixed_offset(),
    )?;
    Ok(a)
}

/// The part of an order that says to show the PDF at `pfad` on the right.
fn zeige_pdf(pfad: &str) -> String {
    format!("; zeigen nur, wo eine Stelle oder Abbildung hilft: `zeige_pdf` mit `quelle` `{pfad}`")
}

/// SL2239 (#2239): explicit instruction against recapping or fast-forwarding completed chapters.
const NICHT_WIEDERHOLEN: &str = "Wiederhole bereits erledigte Kapitel/Abschnitte NICHT und spule sie NICHT im Schnellvorlauf durch — knüpfe exakt am aktuellen Punkt an.";

pub(super) fn rollen_aus_skizze(skizze: Option<&Lehrskizze>, anzahl: usize) -> Vec<Option<&str>> {
    (0..anzahl)
        .map(|i| {
            skizze
                .and_then(|k| k.rollen.get(i))
                .map(String::as_str)
                .filter(|r| !r.is_empty())
        })
        .collect()
}

/// The order for one dot: what to explain, in which style, and each source with how to read it
/// (`datei_lesen`) and show a PDF on the right (`zeige_pdf`). The first dot also names the board.
/// `nochmal` picks another free matrix cell when the step's main tile is already laid.
fn auftrag(
    vault: &Vault,
    brett: &str,
    l: &Lauf,
    s: usize,
    t: Option<usize>,
    nochmal: bool,
) -> Result<String> {
    let schritt = &l.schritte[s];
    let teil = match t {
        Some(t) => format!(
            ", Teil {} von {}: „{}“",
            t + 1,
            schritt.teile.len(),
            schritt.teile[t]
        ),
        None if !schritt.teile.is_empty() => format!(
            ", als eine ganze Kachel mit allen Teilen: „{}“",
            schritt.teile.join("“, „")
        ),
        None => String::new(),
    };
    // T6k: „Weiter“ lays a whole tile with the full explanation; small steps only when he asks.
    let ganz = match ganze_kachel(l) {
        true => {
            " Leg den ganzen Abschnitt auf einmal hin, mit vollständiger Erklärung; kleine \
                 Teilschritte nur, wenn er nachfragt."
        }
        false => "",
    };
    let stil = l
        .stil
        .as_ref()
        .map_or(String::new(), |s| format!(" Stil: {}.", stil_text(s)));
    let erklaere = match l.sitzen.contains(&s) {
        true => {
            "Das sitzt (am Anfang richtig beantwortet): wiederhole es nur knapp mit einem \
                 kleinen Block (`brett_block`)"
        }
        false => "Erkläre genau das mit einem Block (`brett_block`)",
    };
    // LK2: with a sketch the role of the step says how it goes; it stops only where he is to act
    // (`selbst`, `probe`), else the block runs on by itself (LA1). Without a sketch as before.
    let rolle = l
        .skizze
        .as_ref()
        .and_then(|k| k.rollen.get(s))
        .map(String::as_str)
        .unwrap_or_default();
    // KW5c: chapters carry no `probe` step, so the last section of the last chapter asks the probe
    // of the sketch; else `ziel_stand` would stay empty for such a lesson.
    let letzter_abschnitt =
        s + 1 == l.schritte.len() && t.is_none_or(|t| t + 1 == schritt.teile.len());
    let rolle = if rolle == super::spalten::KAPITEL && letzter_abschnitt {
        "probe"
    } else {
        rolle
    };
    let (erklaere, schluss_satz) = match (&l.skizze, rolle) {
        (None, _) => (erklaere.to_string(), "dann halte an: Weiter drückt er."),
        (Some(_), "beispiel") => (
            "Führ das Beispiel der Skizze ganz vor (`brett_block`)".to_string(),
            "dann geht es von selbst weiter.",
        ),
        (Some(_), "selbst") => (
            "Er ist dran: stell die Variante des Beispiels als Aufgabe (`brett_block`), erkläre \
             nichts vorweg"
                .to_string(),
            "dann halte an und warte auf ihn.",
        ),
        (Some(_), "probe") => (
            "Stell die Probe der Skizze als Aufgabe (`brett_block`), erkläre nichts vorweg"
                .to_string(),
            "dann halte an und warte auf ihn.",
        ),
        (Some(_), _) => (erklaere.to_string(), "dann geht es von selbst weiter."),
    };
    // KW3: the number of the big tile he is at, as he says it („von der Zwei weiter“).
    let kachel = match l.ablauf.as_str() {
        "lektion" => format!(" Er ist an Kachel {}.", kachel_nummer(l, s, t)),
        _ => String::new(),
    };
    let matrix_hinweis = if l.ablauf == "lektion" {
        stand(vault, brett).ok().flatten().and_then(|st| {
            let ist_kapitel = l
                .skizze
                .as_ref()
                .is_some_and(|k| super::spalten::hat_kapitel(&k.rollen));
            let schritt_stand = st.schritte.get(s)?;
            let w = match (ist_kapitel, t) {
                (true, Some(ti)) => schritt_stand.teile.get(ti)?.weg.as_ref()?,
                _ => schritt_stand.weg.as_ref()?,
            };
            let geplant = w.matrix.as_ref()?;
            let m = if nochmal && w.hauptkachel.is_some() {
                let rollen_opt = rollen_aus_skizze(l.skizze.as_ref(), l.schritte.len());
                let belegt_zellen: Vec<super::matrix::Zelle> = super::lesen(vault, brett)
                    .ok()
                    .map(|bs| {
                        super::platz::liegt(&bs, &std::collections::BTreeMap::new())
                            .into_iter()
                            .filter_map(|l| l.zelle)
                            .collect()
                    })
                    .unwrap_or_default();
                let (rollen_plan, idx) = if ist_kapitel {
                    let zahlen: Vec<usize> = l.schritte.iter().map(|p| p.teile.len()).collect();
                    let (raster, rollen_je_kachel, _) =
                        weg::kapitel_matrix_plan(&zahlen, &rollen_opt);
                    let pos = raster.iter().position(|k| k.schritt == s && k.teil == t)?;
                    (rollen_je_kachel, pos)
                } else {
                    (rollen_opt, s)
                };
                weg::freie_matrix_zelle(&rollen_plan, idx, &belegt_zellen)
                    .unwrap_or_else(|| geplant.clone())
            } else {
                geplant.clone()
            };
            let buchstabe = m
                .buchstabe
                .as_deref()
                .filter(|b| !b.is_empty())
                .map(|b| format!(", `buchstabe`: \"{b}\""))
                .unwrap_or_default();
            Some(format!(
                "\nMatrix-Raster (verbindlich, kein 1-Spalten-Stapel): `raster`: \"{}\", \
                 `col`: {}, `row`: {}, `spanB`: {}, `spanH`: {}{buchstabe}. \
                 Passende Kachelarten nutzen (`anwendung`, `abfrage` inkl. `feynman` 2×2, \
                 `rechenrahmen`, `aufdecken`, `kopie`, `dreid`).",
                m.raster
                    .as_deref()
                    .unwrap_or(super::matrix::STANDARD_RASTER),
                m.col.unwrap_or(0),
                m.row.unwrap_or(0),
                m.span_b.unwrap_or(1),
                m.span_h.unwrap_or(1),
            ))
        })
    } else {
        None
    };
    let mut auftrag = format!(
        "Schritt {} von {}: „{}“{teil}. {erklaere}, {schluss_satz}{ganz}{stil}{kachel}",
        s + 1,
        l.schritte.len(),
        schritt.titel,
    );
    if let Some(mh) = matrix_hinweis {
        auftrag.push_str(&mh);
    }
    let mut erledigt: Vec<String> = l.schritte[..s]
        .iter()
        .map(|p| format!("„{}“", p.titel))
        .collect();
    if let Some(j) = t {
        for u in &schritt.teile[..j] {
            erledigt.push(format!("„{} – {u}“", schritt.titel));
        }
    }
    if !erledigt.is_empty() {
        auftrag.push_str(&format!(
            "\nBereits erledigt: {}. {NICHT_WIEDERHOLEN}",
            erledigt.join(", ")
        ));
    }
    if let Some(k) = &l.skizze {
        let mut zeilen = vec![format!("Ziel der Lektion: {}", k.ziel)];
        if !rolle.is_empty() {
            zeilen.push(format!("Rolle dieses Schritts: {rolle}"));
        }
        if let Some(h) = &k.huerde {
            zeilen.push(format!("Hürde: {h}"));
        }
        if rolle == "bild" {
            if let Some(b) = &k.bild {
                zeilen.push(format!("Bild: {b}"));
            }
        }
        if matches!(rolle, "beispiel" | "selbst") {
            if let Some(b) = &k.beispiel {
                zeilen.push(format!("Beispiel | Variante: {b}"));
            }
        }
        auftrag.push_str(&format!("\n{}.", zeilen.join(". ")));
    }
    let mut namen = Vec::new();
    for q in &l.quellen {
        let Some(id) = quelle_ort(q) else {
            continue;
        };
        let pfad = datei_von(vault, id)?.map(|(p, _)| p);
        let name = pfad.as_deref().map_or_else(|| id.to_string(), dateiname);
        let zeigen = pfad
            .filter(|p| p.to_lowercase().ends_with(".pdf"))
            .map_or(String::new(), |p| zeige_pdf(&p));
        let was = q
            .abschnitt
            .as_deref()
            .map_or(String::new(), |a| format!(", daraus: {a}"));
        let lesen = if q.datei.is_some() {
            format!("`datei_lesen` mit `datei` {id}")
        } else {
            format!("`lies` mit `quelle` {id}")
        };
        auftrag.push_str(&format!("\nQuelle {name}{was} (lesen: {lesen}{zeigen})."));
        namen.push(name);
    }
    // Free mode has no Go: the board and its name are there already.
    if l.ablauf == "lektion" && (s, t) == (0, erster_teil(l, 0)) {
        let (_, kopf) = super::finde(vault, brett)?;
        let was = l.quellen.iter().find_map(|q| q.abschnitt.clone());
        let dabei = match (namen.is_empty(), was) {
            (true, _) => "ohne Quellen, frei erklärt".to_string(),
            (false, Some(w)) => format!("dabei: {} ({w})", namen.join(", ")),
            (false, None) => format!("dabei: {}", namen.join(", ")),
        };
        let satz = match &l.skizze {
            Some(k) => match &k.erklaer_auftrag {
                Some(ea) => format!(
                    "Sag ganz am Anfang, noch vor Kachel 1, in einem Satz den Erklär-Auftrag an: \
                     „{ea}“ — und womit ihr anfangt."
                ),
                None => "Sag in einem Satz, was er am Ende kann und womit ihr anfangt.".into(),
            },
            None => "Sag in einem Satz, wie es heißt und was dabei ist.".into(),
        };
        auftrag = format!(
            "Go: Die Lektion „{titel}“ beginnt (`brett` {brett}), \
             {dabei}. {satz} (Sag dabei nie „auf dem Whiteboard“, sondern Kachel oder Tafel.)\n{einstieg}{auftrag}",
            titel = kopf.titel,
            einstieg = einstieg_zeilen(vault, brett, &l.plan)?,
        );
    }
    Ok(auftrag)
}

/// What came of the questions at the start of this plan, for the order of the first dot (0.8.9,
/// R6): they lie only in the log, and without them the tutor asked them a second time.
fn einstieg_zeilen(vault: &Vault, brett: &str, plan: &str) -> Result<String> {
    let log = protokoll::lesen(vault, Some(brett))?;
    let art = |e: &Map<String, Value>, a: &str| e.get("art").and_then(Value::as_str) == Some(a);
    let Some(ein) = log
        .iter()
        .find(|e| art(e, "wb_einstieg") && e.get("plan") == Some(&json!(plan)))
    else {
        return Ok(String::new());
    };
    const NICHT: &str = "Stell sie nicht noch einmal und frag kein Vorwissen ab, beginn gleich \
                         mit dem Schritt; was sitzt, kürzer.\n";
    let Some(ids) = ein.get("fragen").and_then(Value::as_array) else {
        return Ok(format!(
            "Die Fragen am Anfang hat er im Fenster übersprungen. {NICHT}"
        ));
    };
    let mut z = String::from("Die Fragen am Anfang hat er im Fenster schon beantwortet:\n");
    for id in ids {
        let von = |a: &str| log.iter().find(|e| art(e, a) && e.get("frage") == Some(id));
        let Some(f) = von("wb_frage") else {
            continue;
        };
        let option = |i: Option<u64>| {
            let idx = usize::try_from(i?).ok()?;
            f.get("optionen")?
                .get(idx)?
                .get("text")?
                .as_str()
                .map(str::to_string)
        };
        let richtig = option(
            f.get("richtig")
                .and_then(|r| r.get(0))
                .and_then(Value::as_u64),
        )
        .unwrap_or_default();
        let urteil = match (von("wb_frage_beantwortet"), von("wb_frage_uebergangen")) {
            (Some(a), _)
                if a.get("richtig").and_then(Value::as_bool) == Some(true)
                    && a.get("geraten").and_then(Value::as_bool) == Some(true) =>
            {
                "richtig, aber geraten / unsicher (nicht als sicher behandeln)".to_string()
            }
            (Some(a), _) if a.get("richtig").and_then(Value::as_bool) == Some(true) => {
                "richtig".to_string()
            }
            (Some(a), _) => format!(
                "falsch, er wählte „{}“, richtig ist „{richtig}“",
                option(a.get("gewaehlt").and_then(Value::as_u64)).unwrap_or_default()
            ),
            (None, Some(u)) if u.get("weiss_nicht").and_then(Value::as_bool) == Some(true) => {
                format!("weiß er nicht mehr, richtig ist „{richtig}“")
            }
            _ => "offen gelassen".to_string(),
        };
        z.push_str(&format!(
            "- „{}“: {urteil}\n",
            f.get("text").and_then(Value::as_str).unwrap_or_default()
        ));
    }
    z.push_str(NICHT);
    Ok(z)
}

/// The dots of the bar (test point 3): before the current one done, it current, after it coming;
/// all done once the plan ended, all coming before the first „Weiter“. `None` without a plan.
pub fn stand(vault: &Vault, brett: &str) -> Result<Option<PlanStand>> {
    let Some(l) = lauf(vault, brett)? else {
        return Ok(None);
    };
    let fertig = l.fertig;
    let je_schritt = kacheln_je_schritt(vault, brett, &l.plan)?;
    let ganz = ganze_kachel(&l);
    let wo = |i: usize, bei: Option<usize>| match bei.map(|b| i.cmp(&b)) {
        _ if fertig => TutorPlanStand::Besucht,
        None | Some(std::cmp::Ordering::Greater) => TutorPlanStand::Kommend,
        Some(std::cmp::Ordering::Less) => TutorPlanStand::Besucht,
        Some(std::cmp::Ordering::Equal) => TutorPlanStand::Aktuell,
    };
    let mut schritte: Vec<PlanPunkt> = l
        .schritte
        .into_iter()
        .enumerate()
        .map(|(i, sch)| {
            let stand = wo(i, l.bei.map(|(s, _)| s));
            let teile = sch
                .teile
                .into_iter()
                .enumerate()
                .map(|(j, titel)| PlanPunkt {
                    titel,
                    stand: match stand {
                        // T6k: a whole tile is at all its parts at once.
                        TutorPlanStand::Aktuell => match l.bei.and_then(|(_, t)| t) {
                            None if ganz => TutorPlanStand::Aktuell,
                            t => wo(j, t),
                        },
                        andere => andere,
                    },
                    teile: Vec::new(),
                    kacheln: Vec::new(),
                    weg: None,
                })
                .collect();
            PlanPunkt {
                titel: sch.titel,
                stand,
                teile,
                kacheln: je_schritt.get(i).cloned().unwrap_or_default(),
                weg: None,
            }
        })
        .collect();
    let mut zwischen = Vec::new();
    if l.ablauf == "lektion" {
        zwischen = weg::setze(
            vault,
            brett,
            &l.plan,
            l.bei.map(|(s, _)| s),
            fertig,
            l.skizze
                .as_ref()
                .is_some_and(|k| super::spalten::hat_kapitel(&k.rollen)),
            &mut schritte,
        )?;
    }
    let theorie = if l.ablauf == "uebung" {
        super::uebung::theorie_weg(vault, brett)?
    } else {
        Vec::new()
    };
    let ziel = l.skizze.as_ref().map(|k| k.ziel.clone());
    let ziel_stand = ziel_stand(vault, brett)?.map(str::to_string);
    let erklaer_auftrag = l.skizze.as_ref().and_then(|k| k.erklaer_auftrag.clone());
    let abspiel = protokoll::lesen(vault, Some(brett))?
        .into_iter()
        .rev()
        .find(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_abspiel")
                && e.get("plan").and_then(Value::as_str) == Some(l.plan.as_str())
        });
    let abschnitte = abspiel
        .as_ref()
        .and_then(|e| e.get("abschnitte")?.as_str().map(str::to_string));
    let abspiel_bis = abspiel
        .as_ref()
        .and_then(|e| e.get("bis")?.as_u64().map(|b| b as usize));
    let schreibort = (l.ablauf == "uebung").then(|| l.schreibort.unwrap_or_default());
    Ok(Some(PlanStand {
        plan: l.plan,
        ablauf: l.ablauf,
        schritte,
        fertig,
        selbst: l.selbst,
        ziel,
        ziel_stand,
        erklaer_auftrag,
        abschnitte,
        abspiel_bis,
        theorie,
        zwischen,
        ausblend_stufe: l.ausblend_stufe,
        schreibort,
    }))
}

/// Where the plan on `brett` stands, as one line for a tutor that did not walk it (LW3: Gemini
/// Live starts in the middle of a lesson and must not answer as if none ran). `None` without a
/// plan, or once it is done.
pub fn stand_zeile(vault: &Vault, brett: &str) -> Result<Option<String>> {
    let Some(st) = stand(vault, brett)? else {
        return Ok(None);
    };
    if st.fertig {
        return Ok(None);
    }
    let titel = |s: TutorPlanStand| {
        st.schritte
            .iter()
            .filter(|p| p.stand == s)
            .map(|p| format!("„{}“", p.titel))
            .collect::<Vec<_>>()
    };
    let liste = |l: Vec<String>| match l.is_empty() {
        true => "nichts".to_string(),
        false => l.join(", "),
    };
    let aktuell_idx = st
        .schritte
        .iter()
        .position(|p| p.stand == TutorPlanStand::Aktuell);
    let mut erledigt = titel(TutorPlanStand::Besucht);
    if let Some(i) = aktuell_idx {
        for teil in st.schritte[i]
            .teile
            .iter()
            .filter(|t| t.stand == TutorPlanStand::Besucht)
        {
            erledigt.push(format!("„{} – {}“", st.schritte[i].titel, teil.titel));
        }
    }
    let jetzt = match aktuell_idx {
        // KW3: in a lesson every step is a big tile with this number; he names them so.
        Some(i) if st.ablauf == "lektion" => {
            let teil = st.schritte[i]
                .teile
                .iter()
                .find(|t| t.stand == TutorPlanStand::Aktuell);
            let abschnitt = teil
                .map(|t| format!(" (Abschnitt „{}“)", t.titel))
                .unwrap_or_default();
            let weg_punkt = teil
                .and_then(|t| t.weg.as_ref())
                .or(st.schritte[i].weg.as_ref());
            let kachel = weg_punkt.map_or_else(|| (i + 1).to_string(), |w| w.nummer.clone());
            let platzhalter = if weg_punkt.is_some_and(|w| w.hauptkachel.is_none()) {
                " [LEERER PLATZHALTER — Kachel liegt noch NICHT auf dem Whiteboard! \
                 Sprich nicht über ihren Inhalt als wäre sie schon sichtbar oder offen, \
                 und ruf `kachel_zeigen` erst auf, wenn sie gelegt ist.]"
            } else {
                ""
            };
            format!(
                "jetzt Schritt {} von {}: „{}“{abschnitt}, an Kachel {kachel}{platzhalter}",
                i + 1,
                st.schritte.len(),
                st.schritte[i].titel,
            )
        }
        Some(i) => {
            let abschnitt = st.schritte[i]
                .teile
                .iter()
                .find(|t| t.stand == TutorPlanStand::Aktuell)
                .map(|t| format!(" (Abschnitt „{}“)", t.titel))
                .unwrap_or_default();
            format!(
                "jetzt Schritt {} von {}: „{}“{abschnitt}",
                i + 1,
                st.schritte.len(),
                st.schritte[i].titel
            )
        }
        None => format!("noch nicht begonnen, {} Schritte", st.schritte.len()),
    };
    let regel = if erledigt.is_empty() {
        String::new()
    } else {
        format!(" {NICHT_WIEDERHOLEN}")
    };
    // #2713: what preparing already built, so he does not build it a second time.
    let vorbereitet = match &st.abschnitte {
        Some(a) => crate::erklaer::stand(vault, a, st.schritte.len())?
            .abschnitte
            .iter()
            .filter(|a| a.spielbar)
            .map(|a| format!("„{}“", st.schritte[a.punkt].titel))
            .collect(),
        None => Vec::new(),
    };
    let vorbereitet = if vorbereitet.is_empty() {
        String::new()
    } else {
        format!(
            " Kacheln schon vorbereitet zu: {}. Nutze sie, bau oder bereite sie nicht noch einmal vor.",
            vorbereitet.join(", ")
        )
    };
    let verdeckte_kacheln: Vec<String> = if st.ablauf == "lektion" {
        let brett_stand = super::lesen(vault, brett).ok();
        let ist_aufdecken_verdeckt = |id: &str| {
            brett_stand.as_ref().is_some_and(|b| {
                b.elemente.iter().any(|l| {
                    l.element.get("id").and_then(Value::as_str) == Some(id)
                        && l.element.get("aufdecken") == Some(&Value::Bool(true))
                })
            })
        };
        st.schritte
            .iter()
            .enumerate()
            .filter_map(|(i, p)| {
                let w = p.weg.as_ref()?;
                let gang_zu = w.gang.as_ref().is_some_and(gang::KachelGang::verdeckt);
                let gang_auf = w.gang.as_ref().is_some_and(|g| g.aufgedeckt);
                let matrix_zu =
                    !gang_auf && w.hauptkachel.as_deref().is_some_and(ist_aufdecken_verdeckt);
                (gang_zu || matrix_zu).then(|| format!("Kachel {}", i + 1))
            })
            .collect()
    } else {
        Vec::new()
    };
    let verdeckt_hinweis = if verdeckte_kacheln.is_empty() {
        String::new()
    } else {
        format!(
            " Verdeckt: {} (nur über `kachel_zeigen` aufdeckbar — behaupte nie im Text, aufgedeckt zu haben, ohne `kachel_zeigen` aufzurufen).",
            verdeckte_kacheln.join(", ")
        )
    };
    let was = if st.ablauf == "uebung" {
        "Übung"
    } else {
        "Lektion"
    };
    Ok(Some(format!(
        "Laufende {was} auf diesem Brett, {jetzt}. Schon erklärt: {}. Danach: {}.{regel}{vorbereitet}{verdeckt_hinweis}\n",
        liste(erledigt),
        liste(titel(TutorPlanStand::Kommend)),
    )))
}

/// The IDs of the tiles laid on `brett` while each step of `plan` ran, by step. By time: the
/// steps (`wb_schritt`) are in the session log, the tiles (`brett_lege`) in the board's own log,
/// both blocks and the tiles of a prepared lesson.
fn kacheln_je_schritt(vault: &Vault, brett: &str, plan: &str) -> Result<Vec<Vec<String>>> {
    let zeit = |e: &Map<String, Value>| {
        e.get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
    };
    let mut schritte: Vec<(DateTime<FixedOffset>, usize)> = protokoll::lesen(vault, Some(brett))?
        .iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_schritt")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
        })
        .filter_map(|e| Some((zeit(e)?, e.get("schritt")?.as_u64()? as usize)))
        .collect();
    schritte.sort_by_key(|(t, _)| *t);
    let mut aus: Vec<Vec<String>> = Vec::new();
    if schritte.is_empty() {
        return Ok(aus);
    }
    for (t, id) in gelegt(vault, brett)? {
        // The step that ran when the tile was laid: the last begun at or before it.
        let Some(&(_, s)) = schritte.iter().rev().find(|(st, _)| *st <= t) else {
            continue;
        };
        if aus.len() <= s {
            aus.resize(s + 1, Vec::new());
        }
        if !aus[s].contains(&id) {
            aus[s].push(id);
        }
    }
    Ok(aus)
}

/// Every tile laid on `brett` with the time it was laid, oldest first.
fn gelegt(vault: &Vault, brett: &str) -> Result<Vec<(DateTime<FixedOffset>, String)>> {
    let (ordner, _) = super::finde(vault, brett)?;
    let mut gelegt: Vec<(DateTime<FixedOffset>, String)> = super::log_zeilen(&ordner)?
        .iter()
        .filter_map(|z| serde_json::from_str::<Map<String, Value>>(&z.text).ok())
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("brett_lege"))
        .filter_map(|e| {
            Some((
                DateTime::parse_from_rfc3339(e.get("t")?.as_str()?).ok()?,
                e.get("element")?.get("id")?.as_str()?.to_string(),
            ))
        })
        .collect();
    gelegt.sort_by_key(|(t, _)| *t);
    Ok(gelegt)
}

pub mod ab;
pub mod gang;
pub(crate) mod gliederung;
pub mod gliederung_modell;
mod seiten;
mod weg;
pub mod zwischen;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod prefetch_tests {
    use super::*;
    use chrono::Local;

    fn test_vault_und_brett(plan_text: &str) -> (tempfile::TempDir, Vault, String) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "T3", dateien::Schalter::Cortex, true).unwrap();
        let wunsch: LektionWunsch = serde_json::from_value(json!({
            "cortex": "T3",
            "was": "Gauß",
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}
        }))
        .unwrap();
        let plan = plan_aus(plan_text).unwrap();
        let b = beginne(&v, &wunsch, &plan, Local::now().fixed_offset()).unwrap();
        (dir, v, b.kopf.id)
    }

    #[test]
    fn vorschau_mutiert_board_log_nicht_und_endet_bei_plan_ende() {
        let (_dir, v, brett) = test_vault_und_brett("Titel: Gauß\n1. Fluss\n2. Divergenz");
        let log_vorher = protokoll::lesen(&v, Some(&brett)).unwrap().len();
        let (ziel, auftrag) = naechster_auftrag_vorschau(&v, &brett).unwrap().unwrap();
        assert_eq!(
            ziel,
            PrefetchZiel::LektionSchritt {
                schritt: 0,
                teil: None
            }
        );
        assert!(!auftrag.is_empty());
        assert_eq!(
            protokoll::lesen(&v, Some(&brett)).unwrap().len(),
            log_vorher,
            "preview must not append to board log"
        );

        let jetzt = Local::now().fixed_offset();
        weiter(&v, &brett, jetzt).unwrap();
        let (ziel2, _) = naechster_auftrag_vorschau(&v, &brett).unwrap().unwrap();
        assert_eq!(
            ziel2,
            PrefetchZiel::LektionSchritt {
                schritt: 1,
                teil: None
            }
        );
        weiter(&v, &brett, jetzt).unwrap();
        // Plan ends on next Weiter -> no prefetch.
        assert!(naechster_auftrag_vorschau(&v, &brett).unwrap().is_none());
    }

    #[test]
    fn vorschau_ueberspringt_vorbereiteten_wb_abschnitt() {
        let (_dir, v, brett) = test_vault_und_brett("Titel: Gauß\n1. Fluss\n2. Divergenz");
        let plan_id = laufender_plan(&v, &brett).unwrap().unwrap();
        let jetzt = Local::now().fixed_offset();
        let seite = r#"<div data-schritt="1" data-teil="a">A</div>"#;
        let n = crate::tafeln::neu(
            &v,
            "Fluss",
            crate::tafeln::Quelle::Geruest(seite),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = crate::tafeln::schreiben(&v, &n).unwrap().id;
        let e = json!({
            "art": "wb_abschnitt",
            "plan": plan_id,
            "punkt": 0,
            "tafel": tafel,
            "drehbuch": [{"satz": "Hallo"}]
        });
        protokoll::schreibe(&v, e.as_object().cloned().unwrap(), jetzt).unwrap();

        assert!(
            naechster_auftrag_vorschau(&v, &brett).unwrap().is_none(),
            "prepared wb_abschnitt step must not trigger LLM prefetch"
        );
    }
}
