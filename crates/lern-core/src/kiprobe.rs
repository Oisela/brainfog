//! Generated exams (`art: ki_probe`, `docs/format/ki-probe.md`).
//!
//! An exam written by an AI holds its own task texts, in the body of one file: nothing of it
//! appears as a task of a topic, and it goes away as a whole. Two ways lead here, the MCP bridge
//! and the button in the app, and both end in [`pruefe`]. The transport of the app way lives in
//! `lern-ki-http`; what the model sees and what comes back into the vault is decided here.
//!
//! An exam kept back (`unberuehrt`) never reaches a model: neither its tasks nor the lessons
//! that hold them are part of the context.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use chrono::NaiveDate;
use serde::Serialize;
use serde_json::{json, Value};
use serde_yaml::{Mapping, Value as Yaml};

use crate::abdeckung;
use crate::altpruefung::{self, Art, KiBeleg, Pruefung};
use crate::atomic::write_atomic_new;
use crate::ausblick::{self, ProbePlan};
use crate::bruecke::MAX_TEXT;
use crate::error::Error;
use crate::frontmatter::{self, Document};
use crate::ki::{self, KiFehler, Prompt};
use crate::objekte::{self, Typ};
use crate::probepruefung;
use crate::{angaben, eingang, log, slug, uebersicht, Id, Vault};

/// The tool the model hands the exam in with.
pub const WERKZEUG: &str = "probe_abgeben";
/// Name of the prompt in `prompts/tutor/` that overrides the bundled one.
pub const PROMPT_NAME: &str = "ki-probe";
pub const STANDARD_PROMPT: &str = include_str!("ki/ki-probe.md");

/// A large exam is no reason for a large context: enough for the style, not the whole subject.
const MAX_KONTEXT: usize = 60_000;
const MAX_THEMA_TEXT: usize = 1_500;
const MAX_KNOTEN_JE_THEMA: usize = 15;
const MAX_BEISPIELE: usize = 6;
const MAX_BEISPIEL_TEXT: usize = 800;
const MAX_TEILE: usize = 30;
const MAX_AUFGABE: usize = 8 * 1024;
const MAX_LOESUNG: usize = 16 * 1024;

/// The texts of one part, from the body of the file.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TeilText {
    pub aufgabe: String,
    pub loesung: String,
}

#[derive(Default)]
struct Gelesen {
    teile: BTreeMap<String, TeilText>,
    fehler: Vec<String>,
}

/// One part is `## <nr>` with `:::frage` and `:::loesung`; text before the first part is free.
fn lesen(body: &str) -> Gelesen {
    let mut g = Gelesen::default();
    let mut nr: Option<String> = None;
    let mut block: Option<bool> = None;
    let mut puffer: Vec<&str> = Vec::new();
    let mut code = false;
    for z in body.lines() {
        let t = z.trim_end();
        if t.trim_start().starts_with("```") {
            code = !code;
        }
        match block {
            Some(frage) if !code && t == ":::" => {
                let text = puffer.join("\n").trim().to_string();
                puffer.clear();
                block = None;
                if let Some(n) = &nr {
                    let e = g.teile.entry(n.clone()).or_default();
                    let ziel = if frage {
                        &mut e.aufgabe
                    } else {
                        &mut e.loesung
                    };
                    *ziel = text;
                }
            }
            Some(_) => puffer.push(z),
            None if code => {}
            None if t == ":::frage" || t == ":::loesung" => {
                if nr.is_none() {
                    g.fehler
                        .push(format!("`{t}` steht vor der ersten Teilaufgabe"));
                }
                block = Some(t == ":::frage");
            }
            None if z.starts_with("## ") => {
                let name = z[3..].trim().to_string();
                if g.teile.contains_key(&name) {
                    g.fehler.push(format!("`## {name}` steht zweimal im Text"));
                }
                g.teile.entry(name.clone()).or_default();
                nr = Some(name);
            }
            None => {}
        }
    }
    if block.is_some() {
        g.fehler
            .push("Ein Block `:::` ist nicht geschlossen".into());
    }
    g
}

/// The texts of all parts, by number. Tolerant, as for reading: [`pruefe`] reports what is wrong.
pub fn teile(body: &str) -> BTreeMap<String, TeilText> {
    lesen(body).teile
}

/// Everything that makes a generated exam invalid, in German, for the MCP findings and the app.
/// `neu`: the text comes from outside; what the learner confirmed may stay `geprueft` in the
/// file, but nothing that arrives may claim it.
pub fn pruefe(doc: &Document, neu: bool) -> Vec<String> {
    let mut f = Vec::new();
    let get = |k: &str| doc.meta.get(k).filter(|v| !v.is_null());
    match (doc.get_str("ki").map(str::trim), neu) {
        (Some("ungeprueft"), _) | (Some("geprueft"), false) => {}
        (Some("geprueft"), true) => f.push(
            "`ki: geprueft` setzt nur der Nutzer in der App; was neu ankommt, ist `ki: ungeprueft`"
                .to_string(),
        ),
        _ => f.push("`ki: ungeprueft` ist Pflicht".to_string()),
    }
    for (feld, warum) in [
        ("datum", "sie wurde nie geschrieben"),
        ("prof", "kein Prof hat sie gestellt"),
        ("link", "sie hat kein Aufgabenblatt"),
        ("herkunft", "das setzt nur ein Import"),
    ] {
        if get(feld).is_some() {
            f.push(format!(
                "`{feld}` gehört nicht in eine KI-Probeprüfung: {warum}"
            ));
        }
    }
    if neu && get("ki_bestaetigt").is_some() {
        f.push("`ki_bestaetigt` schreibt nur die App".into());
    }
    if altpruefung::verdeckt(doc) {
        f.push("`unberuehrt` gibt es nur bei echten Prüfungen".into());
    }
    if !get("dauer")
        .and_then(Yaml::as_u64)
        .is_some_and(|d| (1..=600).contains(&d))
    {
        f.push("`dauer` fehlt: ganze Minuten, die Uhr braucht sie".into());
    }
    let liste = match get("teilaufgaben") {
        Some(Yaml::Sequence(l)) if !l.is_empty() => l,
        _ => {
            f.push("`teilaufgaben` fehlen".into());
            return f;
        }
    };
    if liste.len() > MAX_TEILE {
        f.push(format!("Mehr als {MAX_TEILE} Teilaufgaben"));
    }
    let gelesen = lesen(&doc.body);
    f.extend(gelesen.fehler);
    let mut genannt = BTreeSet::new();
    let mut summe = 0.0;
    for t in liste {
        let nr = match t.get("nr") {
            Some(Yaml::String(s)) => s.trim().to_string(),
            Some(Yaml::Number(n)) => n.to_string(),
            _ => continue, // reported by the exam check
        };
        let punkte = t.get("punkte").and_then(Yaml::as_f64).unwrap_or(0.0);
        summe += punkte;
        if punkte <= 0.0 {
            f.push(format!(
                "Teilaufgabe {nr}: `punkte` müssen größer als 0 sein"
            ));
        }
        let themen = t.get("themen").and_then(Yaml::as_sequence);
        if themen.is_none_or(|l| l.is_empty()) {
            f.push(format!(
                "Teilaufgabe {nr}: `themen` fehlt; ohne Thema steht nichts im Lernstand"
            ));
        }
        if t.get("lektionen").is_some_and(|l| !l.is_null()) {
            f.push(format!(
                "Teilaufgabe {nr}: keine `lektionen`, die Texte stehen in der Datei selbst"
            ));
        }
        match gelesen.teile.get(&nr) {
            None => f.push(format!("Teilaufgabe {nr}: `## {nr}` fehlt im Text")),
            Some(text) => {
                if text.aufgabe.is_empty() {
                    f.push(format!("Teilaufgabe {nr}: `:::frage` fehlt oder ist leer"));
                }
                if text.loesung.is_empty() {
                    f.push(format!(
                        "Teilaufgabe {nr}: `:::loesung` fehlt oder ist leer; ohne sie gibt es keine Selbstkorrektur"
                    ));
                }
            }
        }
        genannt.insert(nr);
    }
    for nr in gelesen.teile.keys().filter(|n| !genannt.contains(*n)) {
        f.push(format!(
            "`## {nr}` steht im Text, aber nicht in `teilaufgaben`"
        ));
    }
    if let Some(max) = get("max").and_then(Yaml::as_f64) {
        if (max - summe).abs() > 1e-9 {
            f.push(format!("`max` ist {max}, die Teilaufgaben ergeben {summe}"));
        }
    }
    f
}

// ---------------------------------------------------------------------------
// The way through the app

#[derive(Debug, thiserror::Error)]
pub enum KiProbeFehler {
    #[error("Für dieses Fach gibt es noch keine Themen, also keine Grundlage.")]
    OhneThemen,
    #[error("Die Antwort passt nicht, es wurde nichts gespeichert: {}", .0.join("; "))]
    Ungueltig(Vec<String>),
    #[error(transparent)]
    Ki(#[from] KiFehler),
    #[error(transparent)]
    Kern(#[from] Error),
}

impl KiProbeFehler {
    pub fn code(&self) -> &'static str {
        match self {
            KiProbeFehler::OhneThemen => "KIPROBE_OHNE_THEMEN",
            KiProbeFehler::Ungueltig(_) => "KIPROBE_UNGUELTIG",
            KiProbeFehler::Ki(e) => e.code(),
            KiProbeFehler::Kern(e) => e.code(),
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        match self {
            KiProbeFehler::Ki(e) => return e.meldung(sprache),
            KiProbeFehler::Kern(e) => return e.meldung(sprache),
            _ => {}
        }
        if !crate::error::ist_englisch(sprache) {
            return self.to_string();
        }
        match self {
            KiProbeFehler::OhneThemen => {
                "This subject has no topics yet, so there is no basis for an exam.".into()
            }
            KiProbeFehler::Ungueltig(gruende) => format!(
                "The response did not match the plan, nothing was saved: {}",
                gruende.join("; ")
            ),
            KiProbeFehler::Ki(_) | KiProbeFehler::Kern(_) => unreachable!(),
        }
    }
}

/// How hard the exam is meant to be, against the real ones.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KiSchwierigkeit.ts"))]
pub enum Schwierigkeit {
    Leichter,
    #[default]
    WieEcht,
    Schwerer,
}

impl Schwierigkeit {
    fn text(self) -> &'static str {
        match self {
            Schwierigkeit::Leichter => {
                "leichter als die echten Prüfungen: kürzere Rechnungen, ein Schritt weniger je Teilaufgabe, nur bekannte Muster"
            }
            Schwierigkeit::WieEcht => "wie die echten Prüfungen",
            Schwierigkeit::Schwerer => {
                "schwerer als die echten Prüfungen: längere Rechnungen, ein Schritt mehr je Teilaufgabe, ein Muster in neuer Verkleidung"
            }
        }
    }
}

/// What the learner chose beside the duration (PP2). The default is what the button did before.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(default)]
pub struct Optionen {
    pub schwierigkeit: Schwierigkeit,
    /// IDs of the topics of the plan to ask about; empty means all of them.
    pub themen: Vec<String>,
    /// The script of the subject as a second source: its sections no past exam asks about.
    pub skriptum: bool,
}

/// What a generated exam is written from. Shown before anything is paid.
#[derive(Debug, Clone)]
pub struct Auftrag {
    pub fach: String,
    pub ordner: PathBuf,
    pub plan: ProbePlan,
    pub prompt: Prompt,
    /// What the vault knows, already without anything kept back.
    pub kontext: String,
    /// Number of the new exam among the generated ones.
    pub nummer: usize,
    pub heute: NaiveDate,
}

fn gekuerzt(text: &str, max: usize) -> &str {
    let mut ende = max.min(text.len());
    while !text.is_char_boundary(ende) {
        ende -= 1;
    }
    &text[..ende]
}

fn stoff(vault: &Vault, plan: &ProbePlan) -> crate::Result<String> {
    let (knoten, _) = objekte::list(vault, Typ::Knoten)?;
    let (themen, _) = objekte::list(vault, Typ::Thema)?;
    let mut t = String::new();
    for p in &plan.themen {
        t.push_str(&format!("### {}\n\n", p.titel));
        if let Some(o) = themen
            .iter()
            .find(|o| o.id().is_some_and(|i| i.to_string() == p.thema))
        {
            let text = o.doc.body.trim();
            if !text.is_empty() {
                t.push_str(&format!("{}\n\n", gekuerzt(text, MAX_THEMA_TEXT)));
            }
        }
        let gehoert = |o: &&objekte::Objekt| {
            o.doc
                .meta
                .get("themen")
                .and_then(Yaml::as_sequence)
                .is_some_and(|l| l.iter().any(|x| x.as_str() == Some(p.thema.as_str())))
        };
        for k in knoten.iter().filter(gehoert).take(MAX_KNOTEN_JE_THEMA) {
            let aussage = k.doc.get_str("aussage").unwrap_or_default();
            t.push_str(&format!("- {}: {aussage}\n", k.titel()));
        }
        t.push('\n');
    }
    Ok(t)
}

/// Style samples from real, visible exams. The exam kept back is out by [`ausblick::belege`].
fn beispiele(pruefungen: &[Pruefung]) -> String {
    let mut t = String::new();
    let teile = ausblick::belege(pruefungen).flat_map(|p| &p.teilaufgaben);
    for a in teile
        .filter(|a| !a.altaufgaben.is_empty())
        .take(MAX_BEISPIELE)
    {
        for text in &a.altaufgaben {
            t.push_str(&format!(
                "- {} Punkte: {}\n",
                a.punkte,
                gekuerzt(text.aufgabe.trim(), MAX_BEISPIEL_TEXT)
            ));
        }
    }
    if t.is_empty() {
        for a in ausblick::belege(pruefungen)
            .flat_map(|p| &p.teilaufgaben)
            .filter(|a| a.titel.is_some())
            .take(MAX_BEISPIELE * 3)
        {
            t.push_str(&format!(
                "- {} Punkte: {}\n",
                a.punkte,
                a.titel.as_deref().unwrap_or_default()
            ));
        }
    }
    t
}

/// What a model gets to see for a subject. The exam kept back has no way in here.
fn kontext(
    vault: &Vault,
    fach: &Document,
    plan: &ProbePlan,
    pruefungen: &[Pruefung],
    opt: &Optionen,
    skript: &str,
) -> crate::Result<String> {
    let mut t = format!(
        "# Fach\n\n{}\n\n# Plan\n\nDauer: {} Minuten, Höchstpunktzahl: {}.\nSchwierigkeit: {}.\n\n",
        fach.get_str("titel").unwrap_or_default(),
        plan.dauer_min,
        plan.max,
        opt.schwierigkeit.text()
    );
    // What the tab "Prüfung" says about the coming exam (0.8.20, F2).
    let a = angaben::lies(fach).unwrap_or_default();
    if let Some(p) = a.prof {
        t.push_str(&format!("Prüfer: {p}\n\n"));
    }
    if let Some(form) = a.form {
        let teile = [
            form.art,
            form.dauer.map(|d| format!("{d} Minuten")),
            form.punkte.map(|p| format!("{p} Punkte")),
            form.text,
        ];
        let teile: Vec<String> = teile.into_iter().flatten().collect();
        t.push_str(&format!("Form: {}\n\n", teile.join(", ")));
    }
    if let Some(text) = a.hilfsmittel.and_then(|h| h.text.or(h.modus)) {
        t.push_str(&format!("Hilfsmittel in der Prüfung: {text}\n\n"));
    }
    if let Some(erlaubt) = a.taschenrechner {
        let wort = if erlaubt { "erlaubt" } else { "nicht erlaubt" };
        t.push_str(&format!("Taschenrechner: {wort}\n\n"));
    }
    for p in &plan.themen {
        t.push_str(&format!(
            "- Thema `{}`: {}, {} Punkte ({})\n",
            p.thema, p.titel, p.punkte, p.grund
        ));
    }
    t.push_str("\n# Was der Vault dazu weiß\n\n## Stoff\n\n");
    t.push_str(&stoff(vault, plan)?);
    if !skript.is_empty() {
        t.push_str(skript);
    }
    let proben = beispiele(pruefungen);
    if !proben.is_empty() {
        t.push_str("## Beispiele echter Prüfungen\n\n");
        t.push_str(&proben);
        t.push('\n');
    }
    let schon: Vec<&str> = pruefungen
        .iter()
        .filter(|p| !p.art.ist_echt())
        .flat_map(|p| &p.teilaufgaben)
        .filter_map(|a| a.titel.as_deref())
        .collect();
    if !schon.is_empty() {
        t.push_str("## Schon erzeugt, bitte nicht wiederholen\n\n");
        for s in schon {
            t.push_str(&format!("- {s}\n"));
        }
    }
    Ok(gekuerzt(&t, MAX_KONTEXT).to_string())
}

/// Puts together what a generated exam is written from. Reads only; nothing is paid yet.
pub fn auftrag(
    vault: &Vault,
    fach_id: &str,
    heute: NaiveDate,
    dauer_min: Option<u32>,
) -> Result<Auftrag, KiProbeFehler> {
    auftrag_mit(vault, fach_id, heute, dauer_min, &Optionen::default())
}

/// Keeps the topics of `plan` that `gewaehlt` names (none named: all) and gives the points of the
/// others to those, so the sum stays the maximum. The ones left keep their order.
fn nur_themen(plan: &mut ProbePlan, gewaehlt: &[String]) -> Result<(), KiProbeFehler> {
    if gewaehlt.is_empty() {
        return Ok(());
    }
    plan.themen.retain(|t| gewaehlt.contains(&t.thema));
    if plan.themen.is_empty() {
        return Err(Error::Rejected(
            "Keines der gewählten Themen gehört zum Plan dieser Prüfung.".into(),
        )
        .into());
    }
    let summe: u32 = plan.themen.iter().map(|t| t.punkte).sum();
    if summe == 0 {
        let n = plan.themen.len() as u32;
        for (i, t) in plan.themen.iter_mut().enumerate() {
            t.punkte = plan.max / n + u32::from((i as u32) < plan.max % n);
        }
        return Ok(());
    }
    let mut vergeben = 0;
    for t in &mut plan.themen {
        t.punkte = (f64::from(t.punkte) * f64::from(plan.max) / f64::from(summe)).floor() as u32;
        vergeben += t.punkte;
    }
    // What the rounding left over goes to the first topics, one point each.
    let rest = plan.max.saturating_sub(vergeben) as usize;
    let n = plan.themen.len();
    for i in 0..rest {
        plan.themen[i % n].punkte += 1;
    }
    Ok(())
}

/// Characters of the script block, excerpts included: the prompt is sent with every attempt.
const MAX_SKRIPT_ZEICHEN: usize = 6000;
/// Characters of the excerpt of one section.
const MAX_AUSZUG_ZEICHEN: usize = 500;

/// The source a reading plan names (by title or file name, as the plan wrote it).
fn quelle_id(quellen: &[(Id, String, String)], name: &str) -> Option<Id> {
    let name = name.trim();
    quellen
        .iter()
        .find(|(_, titel, datei)| titel == name || (!datei.is_empty() && datei == name))
        .map(|(id, _, _)| *id)
}

/// The first page of `seiten` („17–25“, „17“) in the text of the source, in one line and cut to
/// [`MAX_AUSZUG_ZEICHEN`]; `None` if the pages are not there. The plan counts pages as the script
/// does, the text as the PDF: a script with front matter shows a few pages off, which the model
/// can see from the heading it is told to match.
fn auszug(text: &[crate::quelltext::SeitenText], seiten: &str) -> Option<String> {
    let erste: u32 = seiten
        .trim()
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(char::is_ascii_digit)
        .collect::<String>()
        .parse()
        .ok()?;
    let s = text.iter().find(|s| s.seite == erste)?;
    let eine_zeile = s.text.split_whitespace().collect::<Vec<_>>().join(" ");
    if eine_zeile.is_empty() {
        return None;
    }
    let mut aus: String = eine_zeile.chars().take(MAX_AUSZUG_ZEICHEN).collect();
    if eine_zeile.chars().count() > MAX_AUSZUG_ZEICHEN {
        aus.push('…');
    }
    Some(aus)
}

/// The sections of the script (reading plan) that no part of a past exam asks about, for the
/// topics chosen (none chosen: all). Empty without a reading plan. Exams kept back do not count
/// as asked: they would give away what they ask (`abdeckung` leaves them out).
fn skriptum_abschnitte(
    vault: &Vault,
    fach_id: &str,
    heute: NaiveDate,
    gewaehlt: &[String],
) -> crate::Result<String> {
    let a = abdeckung::abdeckung(vault, fach_id, heute)?;
    if !a.leseplan {
        return Ok(String::new());
    }
    let gefragt: BTreeSet<&str> = a
        .teilaufgaben
        .iter()
        .filter(|t| !t.uebung)
        .flat_map(|t| &t.themen)
        .map(|v| v.id.as_str())
        .collect();
    let mut t = String::new();
    let quellen: Vec<(Id, String, String)> = objekte::list(vault, Typ::Quelle)?
        .0
        .iter()
        .filter_map(|o| {
            Some((
                o.id()?,
                o.titel().to_string(),
                o.doc.get_str("datei").unwrap_or_default().to_string(),
            ))
        })
        .collect();
    for ab in a.abschnitte.iter().filter(|ab| {
        !ab.themen.is_empty()
            && ab.themen.iter().all(|v| !gefragt.contains(v.id.as_str()))
            && (gewaehlt.is_empty() || ab.themen.iter().any(|v| gewaehlt.contains(&v.id)))
    }) {
        let wo = match (&ab.quelle, &ab.seiten) {
            (Some(q), Some(s)) => format!(" ({q}, Seiten {s})"),
            (Some(q), None) => format!(" ({q})"),
            _ => String::new(),
        };
        let themen: Vec<&str> = ab.themen.iter().map(|v| v.titel.as_str()).collect();
        t.push_str(&format!(
            "- {} {}{wo}: {}\n",
            ab.nr,
            ab.titel,
            themen.join(", ")
        ));
        // K4: a few lines of the text, so the model sees what the chapter is about and not only
        // its title. Within a budget for the whole block; a source without text adds nothing.
        if t.len() < MAX_SKRIPT_ZEICHEN {
            let q = ab.quelle.as_deref().and_then(|q| quelle_id(&quellen, q));
            let seiten = q.and_then(|id| crate::quelltext::seiten(vault, id).ok());
            if let Some(a) = seiten.and_then(|s| auszug(&s, ab.seiten.as_deref()?)) {
                t.push_str(&format!("  Auszug: {a}\n"));
            }
        }
    }
    if t.is_empty() {
        return Ok(t);
    }
    Ok(format!(
        "## Skriptum: Kapitel, die in keiner Altprüfung gefragt wurden\n\nGib diesen Kapiteln eine eigene Teilaufgabe, soweit der Stoff oben sie trägt; nenne das Kapitel im Titel.\n\n{t}\n"
    ))
}

/// [`auftrag`] with what the learner chose: difficulty, topics and the script as a source.
pub fn auftrag_mit(
    vault: &Vault,
    fach_id: &str,
    heute: NaiveDate,
    dauer_min: Option<u32>,
    opt: &Optionen,
) -> Result<Auftrag, KiProbeFehler> {
    let ordner = uebersicht::fach_verzeichnis(vault, fach_id)?
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    let mut plan = ausblick::lage(vault, fach_id, heute, dauer_min)?
        .plan
        .ok_or(KiProbeFehler::OhneThemen)?;
    nur_themen(&mut plan, &opt.themen)?;
    let (pruefungen, _) = altpruefung::lade_fach(&ordner)?;
    let doc = frontmatter::read(&ordner.join("fach.md"))?;
    let skript = if opt.skriptum {
        skriptum_abschnitte(vault, fach_id, heute, &opt.themen)?
    } else {
        String::new()
    };
    Ok(Auftrag {
        fach: fach_id.to_string(),
        kontext: kontext(vault, &doc, &plan, &pruefungen, opt, &skript)?,
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, STANDARD_PROMPT)?,
        nummer: pruefungen.iter().filter(|p| !p.art.ist_echt()).count() + 1,
        heute,
        ordner,
        plan,
    })
}

/// The tool of the Messages API. Its input is the exam; [`annehmen`] checks every field.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Gibt die fertige Probeprüfung ab. Genau einmal aufrufen, mit allen Teilaufgaben.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["teilaufgaben"],
            "properties": {
                "teilaufgaben": {
                    "type": "array",
                    "minItems": 1,
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["nr", "titel", "punkte", "thema", "aufgabe", "loesung"],
                        "properties": {
                            "nr": {"type": "string", "description": "z. B. 1 oder 2b, eindeutig"},
                            "titel": {"type": "string", "description": "kurz, eine Zeile"},
                            "punkte": {"type": "number", "description": "ganz oder halb"},
                            "thema": {"type": "string", "description": "Thema-ID aus dem Plan"},
                            "aufgabe": {"type": "string", "description": "Aufgabenstellung als Markdown"},
                            "loesung": {"type": "string", "description": "ganzer Lösungsweg als Markdown"},
                        },
                    },
                },
            },
        },
    }])
}

struct Teil {
    nr: String,
    titel: String,
    punkte: f64,
    thema: String,
    aufgabe: String,
    loesung: String,
}

fn nr_gueltig(nr: &str) -> bool {
    !nr.is_empty()
        && nr.len() <= 8
        && nr.chars().next().is_some_and(|c| c.is_ascii_digit())
        && nr
            .chars()
            .all(|c| c.is_ascii_digit() || c.is_ascii_lowercase())
}

/// A line the file format reads as structure must not come out of a model's text.
fn zeilen_fehler(text: &str) -> Option<&'static str> {
    text.lines().find_map(|z| {
        if z.starts_with("## ") {
            Some("eine Zeile beginnt mit `## `")
        } else if z.trim_start().starts_with(":::") {
            Some("eine Zeile beginnt mit `:::`")
        } else if z.trim_start().starts_with("```") {
            Some("Code-Blöcke gehören nicht in eine Prüfung")
        } else {
            None
        }
    })
}

fn teil_lesen(wert: &Value, plan: &ProbePlan, f: &mut Vec<String>) -> Option<Teil> {
    let Some(o) = wert.as_object() else {
        f.push("Eine Teilaufgabe ist kein Objekt".into());
        return None;
    };
    const FELDER: [&str; 6] = ["nr", "titel", "punkte", "thema", "aufgabe", "loesung"];
    if let Some(k) = o.keys().find(|k| !FELDER.contains(&k.as_str())) {
        f.push(format!("Unbekanntes Feld `{k}`"));
    }
    let text = |k: &str| {
        o.get(k)
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
    };
    let nr = text("nr").to_string();
    if !nr_gueltig(&nr) {
        f.push(format!("Ungültige Nummer {nr:?}"));
        return None;
    }
    let titel = text("titel");
    if eingang::check_title(titel).is_err() || titel.contains(":::") {
        f.push(format!("Teilaufgabe {nr}: ungültiger Titel"));
    }
    let punkte = o.get("punkte").and_then(Value::as_f64).unwrap_or(0.0);
    if !(punkte > 0.0 && punkte.is_finite() && (punkte * 2.0).fract() == 0.0) {
        f.push(format!(
            "Teilaufgabe {nr}: Punkte sind ganz oder halb und größer als 0"
        ));
    }
    let thema = text("thema");
    if !plan.themen.iter().any(|t| t.thema == thema) {
        f.push(format!(
            "Teilaufgabe {nr}: Thema {thema:?} steht nicht im Plan"
        ));
    }
    for (name, wert, max) in [
        ("aufgabe", text("aufgabe"), MAX_AUFGABE),
        ("loesung", text("loesung"), MAX_LOESUNG),
    ] {
        if wert.is_empty() {
            f.push(format!("Teilaufgabe {nr}: `{name}` fehlt"));
        } else if wert.len() > max {
            f.push(format!("Teilaufgabe {nr}: `{name}` ist zu lang"));
        } else if let Some(warum) = zeilen_fehler(wert) {
            f.push(format!("Teilaufgabe {nr}: `{name}`: {warum}"));
        }
    }
    Some(Teil {
        titel: titel.to_string(),
        punkte,
        thema: thema.to_string(),
        aufgabe: text("aufgabe").to_string(),
        loesung: text("loesung").to_string(),
        nr,
    })
}

/// The mix has to be the plan: all topics in, the points close to it, the sum exact. An exam that
/// drifts from the plan would not be what the app showed before the call.
fn mischung_fehler(teile: &[Teil], plan: &ProbePlan, f: &mut Vec<String>) {
    let summe: f64 = teile.iter().map(|t| t.punkte).sum();
    if (summe - f64::from(plan.max)).abs() > 1e-9 {
        f.push(format!(
            "Die Punkte ergeben {summe}, geplant sind {}",
            plan.max
        ));
    }
    for p in &plan.themen {
        let ist: f64 = teile
            .iter()
            .filter(|t| t.thema == p.thema)
            .map(|t| t.punkte)
            .sum();
        let soll = f64::from(p.punkte);
        if ist == 0.0 {
            f.push(format!("Thema {:?} fehlt", p.titel));
        } else if (ist - soll).abs() > f64::max(1.0, soll * 0.25) {
            f.push(format!("Thema {:?} hat {ist} statt {soll} Punkte", p.titel));
        }
    }
}

fn datei_text(auftrag: &Auftrag, teile: &[Teil], modell: &str) -> (Id, String, String) {
    let id = Id::new();
    let titel = format!("KI-Probeprüfung {}", auftrag.nummer);
    let mut doc = Document::new(id, "pruefung", &titel);
    doc.set("fach", auftrag.fach.as_str());
    doc.set("art", "ki_probe");
    doc.set("ki", "ungeprueft");
    doc.set("dauer", u64::from(auftrag.plan.dauer_min));
    doc.set("max", u64::from(auftrag.plan.max));
    doc.set("quelle", format!("{modell}, erzeugt am {}", auftrag.heute));
    let liste: Vec<Yaml> = teile
        .iter()
        .map(|t| {
            let mut m = Mapping::new();
            m.insert("nr".into(), t.nr.as_str().into());
            m.insert("punkte".into(), t.punkte.into());
            m.insert("titel".into(), t.titel.as_str().into());
            m.insert(
                "themen".into(),
                Yaml::Sequence(vec![t.thema.as_str().into()]),
            );
            Yaml::Mapping(m)
        })
        .collect();
    doc.set("teilaufgaben", Yaml::Sequence(liste));
    let mut body = String::from("Von einer KI erzeugt, von niemandem geprüft.\n");
    for t in teile {
        body.push_str(&format!(
            "\n## {}\n\n:::frage\n{}\n:::\n\n:::loesung\n{}\n:::\n",
            t.nr, t.aufgabe, t.loesung
        ));
    }
    doc.body = body;
    (id, titel, doc.render())
}

/// A generated exam that made it into the vault.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Angelegt {
    pub pruefung: Id,
    pub titel: String,
    pub datei: PathBuf,
}

/// Takes the tool input of the model: everything is checked before one byte reaches the vault,
/// and nothing that fails leaves a file behind.
pub fn annehmen(
    auftrag: &Auftrag,
    eingabe: &Value,
    modell: &str,
) -> Result<Angelegt, KiProbeFehler> {
    let mut f = Vec::new();
    let liste = eingabe
        .as_object()
        .filter(|o| o.keys().all(|k| k == "teilaufgaben"))
        .and_then(|o| o.get("teilaufgaben"))
        .and_then(Value::as_array)
        .filter(|l| !l.is_empty() && l.len() <= MAX_TEILE);
    let Some(liste) = liste else {
        return Err(KiProbeFehler::Ungueltig(vec![
            "`teilaufgaben` fehlt oder hat nicht 1 bis 30 Einträge".into(),
        ]));
    };
    let teile: Vec<Teil> = liste
        .iter()
        .filter_map(|t| teil_lesen(t, &auftrag.plan, &mut f))
        .collect();
    let mut nummern = BTreeSet::new();
    for t in &teile {
        if !nummern.insert(&t.nr) {
            f.push(format!("Teilaufgabe {} gibt es zweimal", t.nr));
        }
    }
    mischung_fehler(&teile, &auftrag.plan, &mut f);
    if !f.is_empty() {
        return Err(KiProbeFehler::Ungueltig(f));
    }

    let (id, titel, text) = datei_text(auftrag, &teile, modell);
    if text.len() > MAX_TEXT {
        return Err(KiProbeFehler::Ungueltig(vec![
            "Die Prüfung ist zu groß".into()
        ]));
    }
    // The same checks as for the bridge, on the file as it would be read back.
    let doc = frontmatter::parse(&text).map_err(|e| KiProbeFehler::Ungueltig(vec![e]))?;
    let befunde = pruefe(&doc, true);
    if !befunde.is_empty() {
        return Err(KiProbeFehler::Ungueltig(befunde));
    }
    let gelesen =
        Pruefung::from_document(&doc).map_err(|e| KiProbeFehler::Ungueltig(vec![e.to_string()]))?;
    if gelesen
        .teilaufgaben
        .iter()
        .any(|t| t.altaufgaben.is_empty())
    {
        return Err(KiProbeFehler::Ungueltig(vec![
            "Ein Aufgabentext ließ sich nicht zurücklesen".into(),
        ]));
    }
    let ordner = auftrag.ordner.join("pruefungen");
    std::fs::create_dir_all(&ordner).map_err(crate::error::io(&ordner))?;
    let datei = ordner.join(format!("{id}-{}.md", slug::slug(&titel)));
    write_atomic_new(&datei, text.as_bytes())?;
    Ok(Angelegt {
        pruefung: id,
        titel,
        datei,
    })
}

/// Confirms a generated exam. If it was worked through and every part corrected, that is what
/// confirms it; otherwise the learner's word. Either way only the learner's click gets here, and
/// nothing an AI writes can do it. A finished run alone proves nothing: a wrong solution can go
/// unnoticed.
pub fn bestaetigen(vault: &Vault, pruefung: Id) -> crate::Result<KiBeleg> {
    let g = uebersicht::finde_pruefung(vault, pruefung)?
        .ok_or_else(|| Error::Rejected("Diese Prüfung gibt es nicht.".into()))?;
    if g.pruefung.art != Art::KiProbe {
        return Err(Error::Rejected("Das ist keine KI-Probeprüfung.".into()));
    }
    let events_log = log::read_shared(&vault.path("sitzungen"))?;
    let events = &events_log.events;
    let durchgerechnet = probepruefung::probe_ids(events)
        .iter()
        .filter(|(_, p, _)| *p == pruefung)
        .any(|(probe, _, _)| {
            probepruefung::stand(events, *probe, Some(&g.pruefung)).is_some_and(|s| s.vollstaendig)
        });
    let beleg = if durchgerechnet {
        KiBeleg::Rechnung
    } else {
        KiBeleg::Nutzer
    };
    altpruefung::markiere_ki_geprueft(&g.datei, beleg)?;
    Ok(beleg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::objekte;

    const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";

    fn eingabe(plan: &ProbePlan) -> Value {
        let teile: Vec<Value> = plan
            .themen
            .iter()
            .enumerate()
            .map(|(i, t)| {
                json!({
                    "nr": format!("{}", i + 1),
                    "titel": format!("Teil zu {}", t.titel),
                    "punkte": t.punkte,
                    "thema": t.thema,
                    "aufgabe": "Berechne $x$.",
                    "loesung": "Es ist $x = 1$.",
                })
            })
            .collect();
        json!({"teilaufgaben": teile})
    }

    struct Aufbau {
        _dir: tempfile::TempDir,
        vault: Vault,
        fach: String,
        ordner: PathBuf,
        themen: Vec<String>,
    }

    fn aufbau() -> Aufbau {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Festkörper", None).unwrap();
        let mut themen = Vec::new();
        for t in ["Fermigas", "Phononen", "Bloch"] {
            let o = objekte::create(&vault, Typ::Thema, t, fach.id()).unwrap();
            themen.push(o.id().unwrap().to_string());
        }
        let ordner = fach.path.parent().unwrap().to_path_buf();
        Aufbau {
            fach: fach.id().unwrap().to_string(),
            _dir: dir,
            vault,
            ordner,
            themen,
        }
    }

    fn heute() -> NaiveDate {
        "2026-10-31".parse().unwrap()
    }

    fn pruefung_datei(a: &Aufbau, name: &str, kopf: &str, teile: &str, body: &str) {
        let dir = a.ordner.join("pruefungen");
        std::fs::create_dir_all(&dir).unwrap();
        let id = Id::new();
        std::fs::write(
            dir.join(format!("{id}-{name}.md")),
            format!(
                "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {name}\nfach: {}\n{kopf}teilaufgaben:\n{teile}---\n{body}",
                a.fach
            ),
        )
        .unwrap();
    }

    #[test]
    fn the_bundled_prompt_is_valid() {
        let p = ki::prompt_aus_text(STANDARD_PROMPT, None).unwrap();
        assert!(p.text.contains(WERKZEUG));
    }

    #[test]
    fn a_good_answer_becomes_one_file_that_runs_as_a_mock_exam() {
        let a = aufbau();
        let auftrag = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        assert_eq!(auftrag.plan.themen.len(), 3);
        let ok = annehmen(&auftrag, &eingabe(&auftrag.plan), "claude-opus-5-5").unwrap();
        assert_eq!(ok.titel, "KI-Probeprüfung 1");

        let (p, kaputt) = altpruefung::lade_fach(&a.ordner).unwrap();
        assert!(kaputt.is_empty(), "{kaputt:?}");
        assert_eq!(p[0].art, Art::KiProbe);
        assert_eq!(p[0].ki, Some(altpruefung::KiStand::Ungeprueft));
        assert_eq!(p[0].dauer_min, Some(90));
        assert_eq!(p[0].teilaufgaben[0].altaufgaben[0].aufgabe, "Berechne $x$.");
        assert_eq!(
            p[0].teilaufgaben[0].altaufgaben[0].loesung.as_deref(),
            Some("Es ist $x = 1$.")
        );
        assert!(altpruefung::heatmap(&p).familien.is_empty());

        // The clock runs as for any exam, and the solution stays hidden until the hand-in.
        let probe = probepruefung::starte(&a.vault, &p[0], None).unwrap();
        let events = log::read_all(&a.vault.path("sitzungen")).unwrap().events;
        let teile = probepruefung::aufgaben(&events, probe, &p[0]).unwrap();
        assert_eq!(teile[0].altaufgaben[0].loesung, None);
        assert_eq!(teile[0].altaufgaben[0].aufgabe, "Berechne $x$.");
    }

    #[test]
    fn a_bad_answer_leaves_nothing_behind() {
        let a = aufbau();
        let auftrag = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        let gut = eingabe(&auftrag.plan);
        let falsch = |aendern: &dyn Fn(&mut Value)| {
            let mut v = gut.clone();
            aendern(&mut v);
            annehmen(&auftrag, &v, "m").unwrap_err().to_string()
        };
        assert!(falsch(&|v| v["teilaufgaben"][0]["thema"] = json!("erfunden")).contains("Plan"));
        assert!(falsch(&|v| v["teilaufgaben"][0]["punkte"] = json!(1.3)).contains("halb"));
        assert!(falsch(&|v| v["teilaufgaben"][0]["loesung"] = json!("")).contains("loesung"));
        assert!(falsch(&|v| v["teilaufgaben"][0]["aufgabe"] = json!("a\n## 2\nb")).contains("##"));
        assert!(falsch(&|v| v["teilaufgaben"][0]["aufgabe"] = json!(":::loesung")).contains(":::"));
        assert!(falsch(&|v| v["teilaufgaben"][1]["nr"] = json!("1")).contains("zweimal"));
        assert!(falsch(&|v| v["teilaufgaben"][0]["nr"] = json!("../x")).contains("Nummer"));
        assert!(falsch(&|v| v["teilaufgaben"][0]["neu"] = json!(1)).contains("Unbekannt"));
        assert!(falsch(&|v| v["extra"] = json!(1)).contains("teilaufgaben"));
        assert!(falsch(&|v| {
            v["teilaufgaben"].as_array_mut().unwrap().pop();
        })
        .contains("fehlt"));
        assert!(annehmen(&auftrag, &json!("kein Objekt"), "m").is_err());
        assert!(!a.ordner.join("pruefungen").exists());
    }

    #[test]
    fn nothing_of_an_exam_kept_back_reaches_the_model() {
        let a = aufbau();
        // An exercise that holds a task of the exam kept back must not count for its topic.
        let fach: Id = a.fach.parse().unwrap();
        let mut l = objekte::create(&a.vault, Typ::Lektion, "GEHEIMLEKTION", Some(fach)).unwrap();
        l.doc.set("rolle", "uebung");
        l.doc.set("thema", a.themen[2].as_str());
        frontmatter::write(&l.path, &l.doc).unwrap();
        pruefung_datei(
            &a,
            "verdeckt",
            "art: pruefung\ndatum: 2026-01-01\nunberuehrt: true\n",
            &format!(
                "- nr: '1'\n  punkte: 90\n  titel: GEHEIMTITEL\n  themen: [{}]\n  lektionen: [{}]\n",
                a.themen[2],
                l.id().unwrap()
            ),
            "GEHEIMTEXT\n",
        );
        pruefung_datei(
            &a,
            "offen",
            "art: pruefung\ndatum: 2025-01-01\n",
            &format!(
                "- nr: '1'\n  punkte: 10\n  titel: Sichtbarer Titel\n  themen: [{}]\n",
                a.themen[0]
            ),
            "Text\n",
        );
        let auftrag = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        assert!(auftrag.kontext.contains("Sichtbarer Titel"));
        assert!(!auftrag.kontext.contains("GEHEIM"), "{}", auftrag.kontext);
        // Its topic gets no extra weight from it either.
        let lage = ausblick::lage(&a.vault, &a.fach, heute(), None).unwrap();
        let aus = lage.ausblick.unwrap();
        assert_eq!((aus.pruefungen, aus.uebungen), (1, 0));
        assert_eq!(aus.themen[0].thema, a.themen[0]);
    }

    fn leseplan_datei(a: &Aufbau, abschnitte: &str) {
        std::fs::write(
            a.ordner.join("leseplan.md"),
            format!(
                "---\nid: {}\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {}\nabschnitte:\n{abschnitte}---\n",
                Id::new(),
                a.fach
            ),
        )
        .unwrap();
    }

    #[test]
    fn the_learner_chooses_difficulty_topics_and_the_script() {
        let a = aufbau();
        // Phononen is asked in a past exam, Bloch only stands in the script.
        pruefung_datei(
            &a,
            "alt",
            "art: pruefung\ndatum: 2025-01-01\n",
            &format!(
                "- nr: '1'\n  punkte: 10\n  titel: Gefragt\n  themen: [{}]\n",
                a.themen[1]
            ),
            "Text\n",
        );
        leseplan_datei(
            &a,
            &format!(
                "- nr: '3.1'\n  titel: Bloch-Theorem\n  quelle: Skript\n  seiten: 40-50\n  themen: [{}]\n- nr: '2.1'\n  titel: Gitterschwingungen\n  themen: [{}]\n",
                a.themen[2], a.themen[1]
            ),
        );
        let leicht = auftrag_mit(
            &a.vault,
            &a.fach,
            heute(),
            None,
            &Optionen {
                schwierigkeit: Schwierigkeit::Leichter,
                ..Optionen::default()
            },
        )
        .unwrap();
        assert!(leicht.kontext.contains("Schwierigkeit: leichter"));
        assert!(!leicht.kontext.contains("Skriptum"));
        let standard = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        assert!(standard.kontext.contains("Schwierigkeit: wie die echten"));

        let mit = auftrag_mit(
            &a.vault,
            &a.fach,
            heute(),
            None,
            &Optionen {
                skriptum: true,
                ..Optionen::default()
            },
        )
        .unwrap();
        // Only the section no past exam asks about is named.
        assert!(mit
            .kontext
            .contains("3.1 Bloch-Theorem (Skript, Seiten 40-50)"));
        assert!(
            !mit.kontext.contains("Gitterschwingungen"),
            "{}",
            mit.kontext
        );

        // One topic only: it gets all the points, the others are not in the plan.
        let eins = auftrag_mit(
            &a.vault,
            &a.fach,
            heute(),
            None,
            &Optionen {
                themen: vec![a.themen[0].clone(), a.themen[2].clone()],
                ..Optionen::default()
            },
        )
        .unwrap();
        let ids: BTreeSet<&str> = eins.plan.themen.iter().map(|t| t.thema.as_str()).collect();
        assert_eq!(
            ids,
            BTreeSet::from([a.themen[0].as_str(), a.themen[2].as_str()])
        );
        assert!(!ids.contains(&a.themen[1].as_str()));
        assert_eq!(
            eins.plan.themen.iter().map(|t| t.punkte).sum::<u32>(),
            eins.plan.max
        );
        // A choice that is not in the plan is refused, nothing is paid.
        let falsch = auftrag_mit(
            &a.vault,
            &a.fach,
            heute(),
            None,
            &Optionen {
                themen: vec!["erfunden".into()],
                ..Optionen::default()
            },
        );
        assert!(falsch.unwrap_err().to_string().contains("gewählten Themen"));
    }

    #[test]
    fn no_choice_lets_an_exam_kept_back_reach_the_model() {
        let a = aufbau();
        pruefung_datei(
            &a,
            "verdeckt",
            "art: pruefung\ndatum: 2026-01-01\nunberuehrt: true\n",
            &format!(
                "- nr: '1'\n  punkte: 90\n  titel: GEHEIMTITEL\n  themen: [{}]\n",
                a.themen[2]
            ),
            "GEHEIMTEXT\n",
        );
        leseplan_datei(
            &a,
            &format!(
                "- nr: '3.1'\n  titel: Bloch-Theorem\n  themen: [{}]\n",
                a.themen[2]
            ),
        );
        for schwierigkeit in [
            Schwierigkeit::Leichter,
            Schwierigkeit::WieEcht,
            Schwierigkeit::Schwerer,
        ] {
            for themen in [Vec::new(), a.themen.clone(), vec![a.themen[2].clone()]] {
                let opt = Optionen {
                    schwierigkeit,
                    themen,
                    skriptum: true,
                };
                let auftrag = auftrag_mit(&a.vault, &a.fach, heute(), None, &opt).unwrap();
                assert!(!auftrag.kontext.contains("GEHEIM"), "{}", auftrag.kontext);
                // The kept-back exam does not count as asked: the section is still offered.
                assert!(auftrag.kontext.contains("3.1 Bloch-Theorem"));
            }
        }
    }

    #[test]
    fn the_context_names_the_plan_and_earlier_generated_tasks() {
        let a = aufbau();
        let erste = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        annehmen(&erste, &eingabe(&erste.plan), "m").unwrap();
        let zweite = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        assert_eq!(zweite.nummer, 2);
        assert!(zweite
            .kontext
            .contains(&format!("Thema `{}`", zweite.plan.themen[0].thema)));
        assert!(zweite.kontext.contains("nicht wiederholen"));
        assert!(zweite.kontext.contains("Teil zu"));
        let dritte = annehmen(&zweite, &eingabe(&zweite.plan), "m").unwrap();
        assert_eq!(dritte.titel, "KI-Probeprüfung 2");
    }

    #[test]
    fn a_vault_prompt_replaces_the_bundled_one() {
        let a = aufbau();
        let dir = a.vault.path("prompts").join("tutor");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("ki-probe.md"),
            "---\nid: 01M62K1T0RPR0MPT00000000B1\ntyp: prompt\nschema: 1\ntitel: Eigen\nversion: 7\n---\nEigener Text\n",
        )
        .unwrap();
        let auftrag = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        assert_eq!(auftrag.prompt.version, 7);
    }

    #[test]
    fn without_topics_there_is_no_plan() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Leer", None).unwrap();
        let id = fach.id().unwrap().to_string();
        assert!(matches!(
            auftrag(&vault, &id, heute(), None),
            Err(KiProbeFehler::OhneThemen)
        ));
    }

    #[test]
    fn the_check_catches_what_the_bridge_must_refuse() {
        let kopf = format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: X\nfach: {FACH}\nart: ki_probe\n",
            Id::new()
        );
        let gut = "ki: ungeprueft\ndauer: 60\nmax: 5\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  themen: [T]\n---\nVorwort\n\n## 1\n\n:::frage\nA\n:::\n\n:::loesung\nB\n:::\n";
        let befunde = |rest: &str, neu: bool| {
            pruefe(&frontmatter::parse(&format!("{kopf}{rest}")).unwrap(), neu)
        };
        assert_eq!(befunde(gut, true), Vec::<String>::new());
        let hat = |rest: String, neu: bool, wort: &str| {
            let b = befunde(&rest, neu);
            assert!(b.iter().any(|x| x.contains(wort)), "{wort}: {b:?}");
        };
        hat(
            gut.replace("ki: ungeprueft", "ki: geprueft"),
            true,
            "nur der Nutzer",
        );
        assert!(befunde(&gut.replace("ki: ungeprueft", "ki: geprueft"), false).is_empty());
        hat(gut.replace("ki: ungeprueft\n", ""), true, "Pflicht");
        hat(gut.replace("dauer: 60\n", ""), true, "`dauer`");
        hat(gut.replace("max: 5", "max: 6"), true, "`max`");
        hat(
            gut.replace("dauer: 60", "dauer: 60\ndatum: 2026-01-01"),
            true,
            "`datum`",
        );
        hat(
            gut.replace("dauer: 60", "dauer: 60\nprof: X"),
            true,
            "`prof`",
        );
        hat(
            gut.replace("dauer: 60", "dauer: 60\nunberuehrt: true"),
            true,
            "unberuehrt",
        );
        hat(
            gut.replace("dauer: 60", "dauer: 60\nunberuehrt: ja"),
            true,
            "unberuehrt",
        );
        hat(gut.replace("  themen: [T]\n", ""), true, "`themen`");
        hat(
            gut.replace("  themen: [T]", "  themen: [T]\n  lektionen: [L]"),
            true,
            "lektionen",
        );
        hat(gut.replace(":::loesung\nB\n:::", ""), true, "loesung");
        hat(gut.replace("B\n:::", "B"), true, "geschlossen");
        hat(gut.replace("## 1", "## 2"), true, "fehlt im Text");
        hat(format!("{gut}\n## 9\n"), true, "nicht in `teilaufgaben`");
        hat(format!("{gut}\n## 1\n"), true, "zweimal");
    }

    #[test]
    fn code_fences_do_not_end_a_block() {
        let t = teile("## 1\n\n:::frage\nA\n```\n:::\n## 2\n```\nB\n:::\n");
        assert_eq!(t.len(), 1);
        assert!(t["1"].aufgabe.contains(":::") && t["1"].aufgabe.ends_with('B'));
    }

    #[test]
    fn only_a_click_confirms_and_a_finished_run_is_named() {
        let a = aufbau();
        let auftrag = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        let ok = annehmen(&auftrag, &eingabe(&auftrag.plan), "m").unwrap();
        let lies = || altpruefung::lade_fach(&a.ordner).unwrap().0[0].clone();

        // Handed in but not corrected: that is no calculation yet.
        let p = lies();
        let probe = probepruefung::starte(&a.vault, &p, None).unwrap();
        probepruefung::gib_ab(&a.vault, probe).unwrap();
        for t in &p.teilaufgaben[1..] {
            probepruefung::korrigiere(&a.vault, probe, &p, &t.nr, 1.0, None, None).unwrap();
        }
        assert_eq!(
            lies().ki,
            Some(altpruefung::KiStand::Ungeprueft),
            "a run alone confirms nothing"
        );
        let text = std::fs::read_to_string(&ok.datei).unwrap();
        probepruefung::korrigiere(&a.vault, probe, &p, &p.teilaufgaben[0].nr, 1.0, None, None)
            .unwrap();
        assert_eq!(
            bestaetigen(&a.vault, ok.pruefung).unwrap(),
            KiBeleg::Rechnung
        );
        assert_eq!(lies().ki, Some(altpruefung::KiStand::Geprueft));
        assert_eq!(lies().ki_bestaetigt, Some(KiBeleg::Rechnung));

        // Only the two lines changed.
        let danach = std::fs::read_to_string(&ok.datei).unwrap();
        assert_eq!(
            danach
                .replace("ki: geprueft\n", "ki: ungeprueft\n")
                .replace("ki_bestaetigt: rechnung\n", ""),
            text
        );
    }

    #[test]
    fn the_word_of_the_learner_counts_and_real_exams_have_no_such_state() {
        let a = aufbau();
        let auftrag = auftrag(&a.vault, &a.fach, heute(), None).unwrap();
        let ok = annehmen(&auftrag, &eingabe(&auftrag.plan), "m").unwrap();
        assert_eq!(bestaetigen(&a.vault, ok.pruefung).unwrap(), KiBeleg::Nutzer);

        pruefung_datei(
            &a,
            "echt",
            "art: pruefung\n",
            "- nr: '1'\n  punkte: 1\n",
            "",
        );
        let (p, _) = altpruefung::lade_fach(&a.ordner).unwrap();
        let echt = p.iter().find(|p| p.art.ist_echt()).unwrap();
        assert!(bestaetigen(&a.vault, echt.id).is_err());
    }

    /// Testpunkt 24: a generated exam follows examiner, form and aids of the tab "Prüfung".
    #[test]
    fn the_context_names_examiner_form_and_aids_of_the_subject() {
        let a = aufbau();
        crate::bearbeiten::setze_pruefer(&a.vault, &a.fach, "Beispiel").unwrap();
        crate::bearbeiten::setze_taschenrechner(&a.vault, &a.fach, Some(false)).unwrap();
        let form = crate::fachformat::Form {
            art: Some("schriftlich".into()),
            dauer: Some(90),
            punkte: Some(40.0),
            text: Some("fünf Rechenaufgaben".into()),
        };
        crate::bearbeiten::setze_form(&a.vault, &a.fach, &form).unwrap();
        let k = auftrag(&a.vault, &a.fach, heute(), None).unwrap().kontext;
        assert!(k.contains("Prüfer: Beispiel"), "{k}");
        assert!(k.contains("Taschenrechner: nicht erlaubt"), "{k}");
        assert!(
            k.contains("Form: schriftlich, 90 Minuten, 40 Punkte, fünf Rechenaufgaben"),
            "{k}"
        );
    }

    /// K4: the model gets the first lines of a section's page, not only its title.
    #[test]
    fn a_section_of_the_script_comes_with_the_start_of_its_page() {
        use crate::quelltext::SeitenText;
        let text = vec![
            SeitenText {
                seite: 17,
                text: "Das elektrische Feld\n  einer Punktladung ".repeat(40),
            },
            SeitenText {
                seite: 18,
                text: "zweite Seite".into(),
            },
        ];
        let a = auszug(&text, "17–25").unwrap();
        assert!(
            a.starts_with("Das elektrische Feld einer Punktladung"),
            "{a}"
        );
        assert!(a.ends_with('…') && a.chars().count() <= MAX_AUSZUG_ZEICHEN + 1);
        assert_eq!(auszug(&text, "S. 18").unwrap(), "zweite Seite");
        assert_eq!(auszug(&text, "99"), None);
        assert_eq!(auszug(&text, "ohne Zahl"), None);
        let id = Id::new();
        let q = vec![(id, "Skriptum".to_string(), "skript.pdf".to_string())];
        assert_eq!(quelle_id(&q, " Skriptum "), Some(id));
        assert_eq!(quelle_id(&q, "skript.pdf"), Some(id));
        assert_eq!(quelle_id(&q, "andere"), None);
    }

    #[test]
    fn kiprobe_error_codes_and_localized_messages() {
        let faelle = vec![
            KiProbeFehler::OhneThemen,
            KiProbeFehler::Ungueltig(vec!["missing part".into()]),
            KiProbeFehler::Ki(KiFehler::KeinGeraet),
            KiProbeFehler::Kern(Error::EmptyFeedback),
        ];
        let mut codes = BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert_eq!(KiProbeFehler::OhneThemen.code(), "KIPROBE_OHNE_THEMEN");
        assert!(KiProbeFehler::OhneThemen
            .meldung("en")
            .contains("no topics"));
    }
}
