//! The written semester plan (`docs/format/plan.md`): one file per plan in `plaene/`, written by
//! the learner with the tutor or Claude, never by the app itself. What is done comes from the
//! logs, never from the file.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use chrono::{Datelike, Duration, NaiveDate, Weekday};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::lektion::{Befund, Schwere};
use crate::log::{self, Event};
use crate::{checkin, heute, objekte, pause, slug, todo, Id, Vault};

pub mod aenderungen;
pub mod auslastung;
pub mod bearbeiten;
pub mod didaktik;
pub mod fortschritt;
pub mod regeln;
pub mod vorschlag;

pub use aenderungen::{
    abgleich_merken, aenderungen, snooze_setzen, PlanAenderungen, PlanAenderungsArt,
    PlanAenderungsGrund, ART_PLAN_ABGLEICH, ART_PLAN_HINWEIS_SNOOZE, PLAN_ALT_TAGE,
    PRUEFUNG_NAH_TAGE, VERSCHOBENE_SCHWELLE,
};

pub use auslastung::{
    auslastung, vergleichen, wochen_auslastung, AuslastungsLage, FachAnteil, FachDelta,
    PlanAuslastung, PlanVergleich, PostenAenderung, TagAenderung, WochenAenderung,
    WochenAuslastung, WochenVergleich,
};
pub use bearbeiten::{
    posten_notiz_lesen, posten_notiz_schreiben, posten_notizen_aus, punkt_aendern, punkt_einfuegen,
    woche_notiz_lesen, woche_notiz_schreiben, woche_status_setzen, woche_status_setzen_am,
    wochen_notizen_aus, wochen_status_aus, PunktAenderung, PunktEinfuegen, ART_POSTEN_NOTIZ,
    ART_WOCHE_ERLEDIGT, ART_WOCHE_NOTIZ, ART_WOCHE_OFFEN,
};
pub use didaktik::{begruenden, PlanBlock};
pub use fortschritt::{
    fortschritt, lektion_stand, letzter_lerntag, posten_stand, teilaufgabe_stand, thema_stand,
    wochen_rest_vorschlag, wochenende_vorschlag, FachFortschritt, FachRest, FachWocheFortschritt,
    MeilensteinFortschritt, PlanFortschritt, PostenFortschritt, PostenStand, RestPosten,
    StreichOption, VerschiebeOption, WocheFortschritt, WochenStatus, WochenendeEmpfehlung,
    WochenendeVorschlag,
};
pub use regeln::{
    naechster_schritt, posten_titel_von, punkt_ziel, tagesvorschlag, weiter, TagesVorschlag,
    VorschlagGrund, VorschlagPunkt, VorschlagZiel, FRIST_NAH_TAGE,
};
pub use vorschlag::{
    offene_vorschlaege, vorschlaege, vorschlag_lassen, vorschlag_lesen, vorschlag_uebernehmen,
    vorschlagen, PlanVorschlag, VorschlagEingabe, VorschlagStatus, ART_PLAN_VORSCHLAG,
    ART_VORSCHLAG_GELASSEN, ART_VORSCHLAG_UEBERNOMMEN,
};

/// Folder of the plans, one `<id>-<slug>.md` each.
pub const ORDNER: &str = "plaene";
/// `typ` in the frontmatter.
pub const TYP: &str = "plan";
/// `{art:"plan_geaendert", plan, vorher?, nachher, quelle?}` in `journal/`.
pub const ART_PLAN_GEAENDERT: &str = "plan_geaendert";
/// `{art:"posten_erledigt", plan, posten}` in `journal/`: ticked off by hand.
pub const ART_POSTEN_ERLEDIGT: &str = "posten_erledigt";
/// Longer posten texts are rejected, never cut (same limit as a to-do).
pub const MAX_TEXT_ZEICHEN: usize = todo::MAX_TEXT_ZEICHEN;

/// Unknown fields of a part of the plan (rule 4 of `docs/FORMAT.md`).
pub type Weitere = BTreeMap<String, Value>;

/// What kind of day a day of a week is. Days a week does not list are free.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tagesart {
    Ganz,
    Halb,
    Frei,
    /// Travelling: no learning day, but light posten (reading on the train) may stand there.
    Reise,
}

impl Tagesart {
    /// Learning days this day counts for.
    pub fn lerntage(self) -> f64 {
        match self {
            Tagesart::Ganz => 1.0,
            Tagesart::Halb => 0.5,
            Tagesart::Frei | Tagesart::Reise => 0.0,
        }
    }
}

/// One thing to do in a week. Points to at most one object; without one it is free text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Posten {
    pub id: Id,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thema: Option<Id>,
    /// An exercise (lesson with `rolle`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lektion: Option<Id>,
    /// A sheet or past exam; `nr` names one of its tasks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruefung: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nr: Option<String>,
    /// A file of a file vault by its fixed ID (`docs/format/dateien.md`) or a `quelle` object,
    /// never a path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub datei: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seite: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<NaiveDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub farbe: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zeichen: Option<String>,
    /// Fields this version does not know: kept when written, reported by `lern pruefe`.
    #[serde(flatten)]
    pub weitere: Weitere,
}

/// The quota of one subject in one week, in learning days, and its posten in order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FachWoche {
    pub fach: Id,
    #[serde(default)]
    pub lerntage: f64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub posten: Vec<Posten>,
    /// Fields this version does not know: kept when written, reported by `lern pruefe`.
    #[serde(flatten)]
    pub weitere: Weitere,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Woche {
    /// Monday of the week.
    pub ab: NaiveDate,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    #[serde(default)]
    pub tage: BTreeMap<NaiveDate, Tagesart>,
    #[serde(default)]
    pub faecher: Vec<FachWoche>,
    /// Fields this version does not know: kept when written, reported by `lern pruefe`.
    #[serde(flatten)]
    pub weitere: Weitere,
}

impl Woche {
    pub fn lerntage(&self) -> f64 {
        self.tage.values().map(|t| t.lerntage()).sum()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Meilenstein {
    pub tag: NaiveDate,
    pub titel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bedingung: Option<String>,
    /// Fields this version does not know: kept when written, reported by `lern pruefe`.
    #[serde(flatten)]
    pub weitere: Weitere,
}

/// One step of the order in which things are dropped when a week does not work out.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Streichschritt {
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub posten: Vec<Id>,
    /// Fields this version does not know: kept when written, reported by `lern pruefe`.
    #[serde(flatten)]
    pub weitere: Weitere,
}

/// The written part of the overview; what is planned and how full it is gets computed.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Hintergrund {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nicht_im_plan: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub beruht_auf: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub regeln: Vec<String>,
    /// Fields this version does not know: kept when written, reported by `lern pruefe`.
    #[serde(flatten)]
    pub weitere: Weitere,
}

impl Hintergrund {
    fn leer(&self) -> bool {
        self.nicht_im_plan.is_empty()
            && self.beruht_auf.is_empty()
            && self.regeln.is_empty()
            && self.weitere.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Plan {
    pub id: Id,
    pub titel: String,
    #[serde(default)]
    pub wochen: Vec<Woche>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub meilensteine: Vec<Meilenstein>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub streichen: Vec<Streichschritt>,
    #[serde(default, skip_serializing_if = "Hintergrund::leer")]
    pub hintergrund: Hintergrund,
    /// The body below the frontmatter; in the log it travels as `text`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
}

/// Frontmatter keys the plan owns; every other key stays as it was when written.
const SCHLUESSEL: [&str; 5] = [
    "titel",
    "wochen",
    "meilensteine",
    "streichen",
    "hintergrund",
];

impl Plan {
    pub fn posten(&self) -> impl Iterator<Item = &Posten> {
        self.wochen
            .iter()
            .flat_map(|w| &w.faecher)
            .flat_map(|f| &f.posten)
    }

    /// The week a day falls in, if the plan has it.
    pub fn woche(&self, tag: NaiveDate) -> Option<&Woche> {
        self.wochen
            .iter()
            .find(|w| (w.ab..w.ab + Duration::days(7)).contains(&tag))
    }

    fn aus_dokument(doc: &Document) -> std::result::Result<Plan, String> {
        if doc.get_str("typ") != Some(TYP) {
            return Err(format!("`typ` ist nicht `{TYP}`"));
        }
        let mut plan: Plan = serde_yaml::from_value(serde_yaml::Value::Mapping(doc.meta.clone()))
            .map_err(|e| e.to_string())?;
        plan.text = doc.body.clone();
        Ok(plan)
    }
}

/// Plan files that could not be read, with the reason.
pub type Unlesbar = Vec<(PathBuf, String)>;

/// Every plan in `plaene/`, sorted by ID, and the files that could not be read.
pub fn alle(vault: &Vault) -> Result<(Vec<(PathBuf, Plan)>, Unlesbar)> {
    let mut plaene = Vec::new();
    let mut kaputt = Vec::new();
    for datei in dateien(vault)? {
        match frontmatter::read(&datei)
            .map_err(|e| e.to_string())
            .and_then(|d| Plan::aus_dokument(&d))
        {
            Ok(p) => plaene.push((datei, p)),
            Err(e) => kaputt.push((datei, e)),
        }
    }
    plaene.sort_by_key(|(_, p)| p.id);
    Ok((plaene, kaputt))
}

/// Reads one plan by ID. Refuses when a file for that ID exists in `plaene/` but is unreadable.
pub fn lesen(vault: &Vault, id: Id) -> Result<Option<Plan>> {
    let (plaene, kaputt) = alle(vault)?;
    pruefe_unlesbar(&kaputt, id)?;
    Ok(plaene.into_iter().find(|(_, p)| p.id == id).map(|(_, p)| p))
}

pub(super) fn kaputte_datei(kaputt: &[(PathBuf, String)], id: Id) -> Option<&Path> {
    let prefix = id.to_string();
    kaputt
        .iter()
        .find(|(d, _)| {
            d.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
        })
        .map(|(d, _)| d.as_path())
}

fn pruefe_unlesbar(kaputt: &[(PathBuf, String)], id: Id) -> Result<()> {
    if let Some(d) = kaputte_datei(kaputt, id) {
        return Err(Error::Rejected(format!(
            "Die Datei dieses Plans ist nicht lesbar ({}); erst reparieren.",
            d.display()
        )));
    }
    Ok(())
}

/// The plan in force on `tag`: the one whose weeks hold the day, the youngest (largest ID) if
/// several do.
pub fn gilt_am(vault: &Vault, tag: NaiveDate) -> Result<Option<Plan>> {
    Ok(alle(vault)?
        .0
        .into_iter()
        .map(|(_, p)| p)
        .rfind(|p| p.woche(tag).is_some()))
}

/// Writes a plan (new or changed) after checking it, and logs the change with before and after.
/// An unchanged plan writes nothing. `quelle` is `tutor` or `bruecke`, `None` for the learner.
pub fn schreiben(vault: &Vault, plan: &Plan, quelle: Option<&str>) -> Result<PathBuf> {
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    schreiben_gesperrt(vault, plan, quelle)
}

/// Like [`schreiben`], for callers already holding `bruecke::sperre_nehmen`.
pub(super) fn schreiben_gesperrt(
    vault: &Vault,
    plan: &Plan,
    quelle: Option<&str>,
) -> Result<PathBuf> {
    let fehler: Vec<String> = pruefe_plan(Some(vault), plan)
        .into_iter()
        .filter(|b| b.schwere == Schwere::Fehler)
        .map(|b| b.text)
        .collect();
    if !fehler.is_empty() {
        return Err(Error::Rejected(fehler.join(" ")));
    }
    let (plaene, kaputt) = alle(vault)?;
    // A second file with the same ID would leave two plans after the conflict is repaired.
    pruefe_unlesbar(&kaputt, plan.id)?;
    let alt = plaene.into_iter().find(|(_, p)| p.id == plan.id);
    if alt.as_ref().is_some_and(|(_, p)| p == plan) {
        return Ok(alt.map(|(d, _)| d).unwrap_or_default());
    }
    let (datei, mut doc) = match &alt {
        Some((d, _)) => (d.clone(), frontmatter::read(d)?),
        None => (
            vault
                .path(ORDNER)
                .join(slug::file_name(&plan.id, &plan.titel)),
            Document::new(plan.id, TYP, &plan.titel),
        ),
    };
    let serde_yaml::Value::Mapping(neu) =
        serde_yaml::to_value(plan).map_err(|e| Error::InvalidObject(e.to_string()))?
    else {
        return Err(Error::InvalidObject("plan is not a mapping".into()));
    };
    for k in SCHLUESSEL {
        doc.meta.remove(k);
        if let Some(v) = neu.get(k) {
            doc.meta.insert(k.into(), v.clone());
        }
    }
    doc.body = plan.text.clone();
    std::fs::create_dir_all(vault.path(ORDNER)).map_err(io(vault.path(ORDNER)))?;
    frontmatter::write(&datei, &doc)?;

    let json = |p: &Plan| serde_json::to_value(p).map_err(|e| Error::InvalidObject(e.to_string()));
    let mut e = Event::new();
    e.insert("art".into(), ART_PLAN_GEAENDERT.into());
    e.insert("plan".into(), plan.id.to_string().into());
    if let Some((_, p)) = &alt {
        e.insert("vorher".into(), json(p)?);
    }
    e.insert("nachher".into(), json(plan)?);
    if let Some(q) = quelle.map(str::trim).filter(|q| !q.is_empty()) {
        e.insert("quelle".into(), q.into());
    }
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(datei)
}

/// Ticks a posten off by hand (free text, or anything the logs cannot tell). Twice writes
/// nothing more; a posten the plan does not have is refused.
pub fn posten_abhaken(vault: &Vault, plan: Id, posten: Id) -> Result<()> {
    let (plaene, _) = alle(vault)?;
    let bekannt = plaene
        .iter()
        .any(|(_, p)| p.id == plan && p.posten().any(|x| x.id == posten));
    if !bekannt {
        return Err(Error::Rejected(
            "Diesen Posten gibt es im Plan nicht.".into(),
        ));
    }
    let events_log = log::read_shared(&vault.path("journal"))?;
    let events = &events_log.events;
    if abgehakte_posten(events).contains(&posten) {
        return Ok(());
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_POSTEN_ERLEDIGT.into());
    e.insert("plan".into(), plan.to_string().into());
    e.insert("posten".into(), posten.to_string().into());
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// The posten ticked off by hand, from `journal/` events.
pub fn abgehakte_posten(events: &[Event]) -> HashSet<Id> {
    events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some(ART_POSTEN_ERLEDIGT))
        .filter(|e| id_feld(e, "plan").is_some())
        .filter_map(|e| id_feld(e, "posten"))
        .collect()
}

fn id_feld(e: &Event, k: &str) -> Option<Id> {
    e.get(k).and_then(Value::as_str)?.parse().ok()
}

fn dateien(vault: &Vault) -> Result<Vec<PathBuf>> {
    let ordner = vault.path(ORDNER);
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(&ordner)(e)),
    };
    let mut aus: Vec<PathBuf> = eintraege
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "md") && p.is_file())
        .collect();
    aus.sort();
    Ok(aus)
}

/// Everything wrong with a plan. With a vault, references are checked too.
pub fn pruefe_plan(vault: Option<&Vault>, plan: &Plan) -> Vec<Befund> {
    let mut b = Vec::new();
    let mut fehler = |t: String| b.push(Befund::fehler(None, t));
    if plan.titel.trim().is_empty() {
        fehler("Der Plan braucht einen `titel`.".into());
    }
    if plan.wochen.is_empty() {
        fehler("Der Plan hat keine Woche.".into());
    }
    let mut posten_ids = HashSet::new();
    let mut vorige: Option<NaiveDate> = None;
    for w in &plan.wochen {
        let wann = format!("Woche ab {}", w.ab);
        if w.ab.weekday() != Weekday::Mon {
            fehler(format!("{wann}: `ab` ist kein Montag."));
        }
        if vorige.is_some_and(|v| w.ab <= v) {
            fehler(format!("{wann}: Wochen stehen aufsteigend und je einmal."));
        }
        vorige = Some(w.ab);
        if let Some(t) = w
            .tage
            .keys()
            .find(|t| !(w.ab..w.ab + Duration::days(7)).contains(t))
        {
            fehler(format!("{wann}: Tag {t} liegt nicht in dieser Woche."));
        }
        let mut faecher = HashSet::new();
        for f in &w.faecher {
            if !faecher.insert(f.fach) {
                fehler(format!("{wann}: Fach {} steht zweimal.", f.fach));
            }
            if !(f.lerntage.is_finite() && f.lerntage >= 0.0 && (f.lerntage * 2.0).fract() == 0.0) {
                fehler(format!(
                    "{wann}: `lerntage` ist eine Zahl ≥ 0 in halben Tagen, nicht {}.",
                    f.lerntage
                ));
            }
            for p in &f.posten {
                if !posten_ids.insert(p.id) {
                    fehler(format!("Posten {} steht zweimal im Plan.", p.id));
                }
                if let Some(d) = p.tag {
                    if !(w.ab..w.ab + Duration::days(7)).contains(&d) {
                        fehler(format!(
                            "{wann}, Posten {}: Datum {d} liegt nicht in dieser Woche.",
                            p.id
                        ));
                    }
                }
                if let Some(t) = posten_fehler(p) {
                    fehler(format!("{wann}, Posten {}: {t}", p.id));
                }
            }
        }
    }
    for m in &plan.meilensteine {
        if m.titel.trim().is_empty() {
            fehler(format!("Meilenstein am {}: `titel` fehlt.", m.tag));
        }
    }
    for s in &plan.streichen {
        if s.text.trim().is_empty() {
            fehler("Ein Schritt in `streichen` hat keinen `text`.".into());
        }
        if let Some(p) = s.posten.iter().find(|p| !posten_ids.contains(p)) {
            fehler(format!(
                "`streichen` nennt Posten {p}, den der Plan nicht hat."
            ));
        }
    }
    if let Some(v) = vault {
        b.extend(verweise(v, plan));
    }
    b.extend(unbekannte(plan));
    b
}

/// Unknown fields stay in the file, but this version does not count them: a typo like
/// `lerntag:` or `blatt:` would otherwise go unnoticed.
fn unbekannte(plan: &Plan) -> Vec<Befund> {
    let mut stellen: Vec<(String, &Weitere)> =
        vec![("am Hintergrund".into(), &plan.hintergrund.weitere)];
    for w in &plan.wochen {
        stellen.push((format!("an der Woche ab {}", w.ab), &w.weitere));
        for f in &w.faecher {
            stellen.push((
                format!("am Fach {} der Woche ab {}", f.fach, w.ab),
                &f.weitere,
            ));
            stellen.extend(
                f.posten
                    .iter()
                    .map(|p| (format!("am Posten {}", p.id), &p.weitere)),
            );
        }
    }
    stellen.extend(
        plan.meilensteine
            .iter()
            .map(|m| (format!("am Meilenstein am {}", m.tag), &m.weitere)),
    );
    stellen.extend(
        plan.streichen
            .iter()
            .map(|x| (format!("an „{}“ in `streichen`", x.text), &x.weitere)),
    );
    stellen
        .into_iter()
        .flat_map(|(wo, weitere)| {
            weitere.keys().map(move |k| {
                Befund::warnung(
                    None,
                    format!("Unbekanntes Feld `{k}` {wo}: bleibt stehen, zählt aber nicht."),
                )
            })
        })
        .collect()
}

/// What is wrong with one posten on its own.
fn posten_fehler(p: &Posten) -> Option<String> {
    let ziele = [p.thema, p.lektion, p.pruefung, p.datei]
        .iter()
        .filter(|z| z.is_some())
        .count();
    let text = p.text.as_deref().map(str::trim).unwrap_or_default();
    if ziele > 1 {
        Some("zeigt auf mehr als ein Ziel (`thema`, `lektion`, `pruefung`, `datei`).".into())
    } else if ziele == 0 && text.is_empty() {
        Some("braucht ein Ziel oder einen `text`.".into())
    } else if p.nr.is_some() && p.pruefung.is_none() {
        Some("`nr` gibt es nur mit `pruefung`.".into())
    } else if p.nr.as_deref().is_some_and(|n| n.trim().is_empty()) {
        Some("`nr` darf nicht leer sein.".into())
    } else if p.seite.is_some() && p.datei.is_none() {
        Some("`seite` gibt es nur mit `datei`.".into())
    } else if p.seite == Some(0) {
        Some("`seite` zählt ab 1.".into())
    } else if text.chars().count() > MAX_TEXT_ZEICHEN {
        Some(format!("`text` hat höchstens {MAX_TEXT_ZEICHEN} Zeichen."))
    } else if p
        .farbe
        .as_deref()
        .is_some_and(|f| !crate::felder::farbe_ok(f))
    {
        Some("`farbe` ist eine Farbe `#rrggbb` in Anführungszeichen, z. B. `'#3a6ea5'`.".into())
    } else {
        p.zeichen.as_deref().and_then(bearbeiten::zeichen_fehler)
    }
}

/// Subjects, topics, lessons and exams the plan names must be objects of that kind.
fn verweise(vault: &Vault, plan: &Plan) -> Vec<Befund> {
    let typen: HashMap<Id, String> = objekte::alle(vault)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|o| Some((o.id()?, o.doc.get_str("typ")?.to_string())))
        .collect();
    let mut b = Vec::new();
    let mut pruefe = |id: Id, typ: &str| {
        if typen.get(&id).map(String::as_str) != Some(typ) {
            b.push(Befund::fehler(
                None,
                format!("{id} ist kein Objekt vom Typ `{typ}` im Vault."),
            ));
        }
    };
    for w in &plan.wochen {
        for f in &w.faecher {
            pruefe(f.fach, "fach");
            for p in &f.posten {
                let ziele = [
                    (p.thema, "thema"),
                    (p.lektion, "lektion"),
                    (p.pruefung, "pruefung"),
                ];
                for (id, typ) in ziele {
                    if let Some(id) = id {
                        pruefe(id, typ);
                    }
                }
            }
        }
    }
    b
}

/// For `lern pruefe`: every plan file, and what is wrong with it, with the format of 0.8.20 in
/// `journal/` (check-in, check-out, deadlines, pauses, plan changes) and the `farbe` of every
/// subject. Log findings are reported on the `journal/` folder.
pub fn pruefe(vault: &Vault) -> Result<(Vec<PathBuf>, crate::karten::Befunde)> {
    let (plaene, kaputt) = alle(vault)?;
    let mut befunde: crate::karten::Befunde = kaputt
        .into_iter()
        .map(|(d, e)| (d, Befund::fehler(None, format!("Plan nicht lesbar: {e}"))))
        .collect();
    let mut ids: HashMap<Id, &Path> = HashMap::new();
    for (datei, p) in &plaene {
        if let Some(erste) = ids.insert(p.id, datei) {
            befunde.push((
                datei.clone(),
                Befund::fehler(
                    None,
                    format!("Plan-ID {} gibt es schon in {}", p.id, erste.display()),
                ),
            ));
        }
        for b in pruefe_plan(Some(vault), p) {
            befunde.push((datei.clone(), b));
        }
    }
    let journal = vault.path("journal");
    let events_log = log::read_shared(&journal)?;
    let events = &events_log.events;
    for e in events {
        if let Some(t) = journal_fehler(e) {
            let wann = e.get("t").and_then(Value::as_str).unwrap_or("ohne Zeit");
            let art = e.get("art").and_then(Value::as_str).unwrap_or_default();
            befunde.push((
                journal.clone(),
                Befund::warnung(None, format!("`{art}` vom {wann} wird übersprungen: {t}")),
            ));
        }
    }
    for o in objekte::list(vault, objekte::Typ::Fach)?.0 {
        if let Some(t) = crate::felder::farbe_fehler(&o.doc) {
            befunde.push((o.path.clone(), Befund::fehler(None, t)));
        }
    }
    Ok((plaene.into_iter().map(|(d, _)| d).collect(), befunde))
}

/// Why a `journal/` line of the 0.8.20 format would be skipped by its reader, if it would be.
fn journal_fehler(e: &Event) -> Option<String> {
    let art = e.get("art").and_then(Value::as_str)?;
    let ohne = |k: &str| {
        id_feld(e, k)
            .is_none()
            .then(|| format!("`{k}` ist keine ID"))
    };
    match art {
        ART_PLAN_GEAENDERT => ohne("plan").or_else(|| {
            e.get("nachher")
                .is_none_or(|n| serde_json::from_value::<Plan>(n.clone()).is_err())
                .then(|| "`nachher` ist kein Plan".into())
        }),
        ART_POSTEN_ERLEDIGT => ohne("plan").or_else(|| ohne("posten")),
        ART_PLAN_VORSCHLAG | ART_VORSCHLAG_UEBERNOMMEN | ART_VORSCHLAG_GELASSEN => {
            vorschlag::journal_fehler(e)
        }
        checkin::ART_CHECKIN => checkin::checkin_lesen(e)
            .is_none()
            .then(|| "unlesbar".into()),
        heute::ART_CHECKOUT => checkin::checkout_lesen(e)
            .is_none()
            .then(|| "unlesbar".into()),
        pause::ART_PAUSIERT | pause::ART_FORTGESETZT => pause::zeile_lesen(e)
            .is_none()
            .then(|| "`fach` oder `tag` fehlt".into()),
        todo::ART_TODO_GEAENDERT => todo::aenderung_lesen(e)
            .is_none()
            .then(|| "unlesbar".into()),
        ART_POSTEN_NOTIZ | ART_WOCHE_ERLEDIGT | ART_WOCHE_OFFEN | ART_WOCHE_NOTIZ => {
            bearbeiten::journal_fehler(e)
        }
        ART_PLAN_ABGLEICH | ART_PLAN_HINWEIS_SNOOZE => aenderungen::journal_fehler(e),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn objekt(v: &Vault, ordner: &str, typ: &str) -> Id {
        let id = Id::new();
        let d = v.path(ordner);
        std::fs::create_dir_all(&d).unwrap();
        frontmatter::write(&d.join(format!("{id}-x.md")), &Document::new(id, typ, "X")).unwrap();
        id
    }

    fn fach(v: &Vault) -> Id {
        let id = Id::new();
        let d = v.path("faecher").join(format!("{id}-t3"));
        std::fs::create_dir_all(&d).unwrap();
        frontmatter::write(&d.join("fach.md"), &Document::new(id, "fach", "T3")).unwrap();
        id
    }

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    /// A plan as Claude would enter it (Testpunkt 1): weeks, days, quota, posten of every
    /// kind, a milestone, the drop order and the background.
    fn beispiel(fach: Id, thema: Id, blatt: Id) -> Plan {
        let p = |f: fn(&mut Posten)| {
            let mut p = Posten {
                id: Id::new(),
                thema: None,
                lektion: None,
                pruefung: None,
                nr: None,
                datei: None,
                seite: None,
                text: None,
                tag: None,
                farbe: None,
                zeichen: None,
                weitere: Weitere::new(),
            };
            f(&mut p);
            p
        };
        let mut posten = vec![
            p(|_| {}),
            p(|_| {}),
            p(|_| {}),
            p(|x| x.text = Some("WSP Text fertig".into())),
        ];
        posten[0].thema = Some(thema);
        posten[1].pruefung = Some(blatt);
        posten[1].nr = Some("3".into());
        posten[2].datei = Some(Id::new());
        posten[2].seite = Some(12);
        let streich = posten[3].id;
        Plan {
            id: Id::new(),
            titel: "Bis Ende Jänner".into(),
            wochen: vec![Woche {
                ab: tag("2026-12-07"),
                titel: Some("Diese Woche".into()),
                tage: [
                    (tag("2026-12-09"), Tagesart::Ganz),
                    (tag("2026-12-11"), Tagesart::Reise),
                    (tag("2026-12-12"), Tagesart::Halb),
                ]
                .into(),
                faecher: vec![FachWoche {
                    fach,
                    lerntage: 1.5,
                    posten,
                    weitere: Weitere::new(),
                }],
                weitere: Weitere::new(),
            }],
            meilensteine: vec![Meilenstein {
                tag: tag("2026-12-23"),
                titel: "Check".into(),
                bedingung: Some("T3 Kapitel 1–5 einmal durch".into()),
                weitere: Weitere::new(),
            }],
            streichen: vec![Streichschritt {
                text: "T4 Stufe 3".into(),
                posten: vec![streich],
                weitere: Weitere::new(),
            }],
            hintergrund: Hintergrund {
                nicht_im_plan: vec!["E4 (pausiert)".into()],
                beruht_auf: vec!["Ein Lerntag sind 5 bis 6 Stunden.".into()],
                regeln: vec!["Zuerst auf Kosten von T4.".into()],
                weitere: Weitere::new(),
            },
            text: "Notiz zum Plan.\n".into(),
        }
    }

    #[test]
    fn plan_round_trips_and_logs_before_and_after() {
        let (_d, v) = vault();
        let f = fach(&v);
        let plan = beispiel(
            f,
            objekt(&v, "faecher/x/themen", "thema"),
            objekt(&v, "faecher/x/pruefungen", "pruefung"),
        );
        let datei = schreiben(&v, &plan, Some("bruecke")).unwrap();
        assert!(datei.starts_with(v.path(ORDNER)));
        assert!(datei
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(&plan.id.to_string()));
        let (alle_plaene, kaputt) = alle(&v).unwrap();
        assert!(kaputt.is_empty(), "{kaputt:?}");
        assert_eq!(alle_plaene[0].1, plan);
        assert_eq!(plan.wochen[0].lerntage(), 1.5);

        // A hand-written field survives a change; the change is logged with before and after.
        let mut doc = frontmatter::read(&datei).unwrap();
        doc.set("eigenes", "bleibt");
        frontmatter::write(&datei, &doc).unwrap();
        let mut neu = plan.clone();
        neu.wochen[0].tage.insert(tag("2026-12-11"), Tagesart::Frei);
        schreiben(&v, &neu, None).unwrap();
        assert_eq!(
            frontmatter::read(&datei).unwrap().get_str("eigenes"),
            Some("bleibt")
        );
        // Unchanged writes nothing.
        schreiben(&v, &neu, None).unwrap();
        let ev = log::read_all(&v.path("journal")).unwrap().events;
        assert_eq!(ev.len(), 2);
        assert_eq!(ev[0]["quelle"], json!("bruecke"));
        assert_eq!(ev[0].get("vorher"), None);
        assert_eq!(ev[1]["vorher"], serde_json::to_value(&plan).unwrap());
        assert_eq!(ev[1]["nachher"], serde_json::to_value(&neu).unwrap());
        assert_eq!(ev[1].get("quelle"), None);
        assert_eq!(journal_fehler(&ev[1]), None);

        assert_eq!(gilt_am(&v, tag("2026-12-13")).unwrap(), Some(neu.clone()));
        assert_eq!(gilt_am(&v, tag("2026-12-14")).unwrap(), None);

        // A file broken by a sync conflict is not written around.
        std::fs::write(&datei, "---\n<<<<<<< HEAD\n").unwrap();
        assert!(schreiben(&v, &neu, None).is_err());
        assert_eq!(dateien(&v).unwrap(), vec![datei.clone()]);
    }

    /// Rule 4: a field this version does not know survives a change, and is reported.
    #[test]
    fn unknown_fields_inside_the_plan_survive_and_are_reported() {
        let (_d, v) = vault();
        let plan = beispiel(
            fach(&v),
            objekt(&v, "faecher/x/themen", "thema"),
            objekt(&v, "faecher/x/pruefungen", "pruefung"),
        );
        let datei = schreiben(&v, &plan, None).unwrap();
        let text = std::fs::read_to_string(&datei).unwrap();
        assert!(text.contains("    lerntage: 1.5\n"), "{text}");
        let text = text
            .replacen(
                "    lerntage: 1.5\n",
                "    lerntage: 1.5\n    lerntag: 2\n",
                1,
            )
            .replacen("    - id: ", "    - art: neu\n      id: ", 1);
        std::fs::write(&datei, text).unwrap();
        let (mut plaene, kaputt) = alle(&v).unwrap();
        assert!(
            kaputt.is_empty(),
            "{kaputt:?}\n{}",
            std::fs::read_to_string(&datei).unwrap()
        );
        let mut mit = plaene.remove(0).1;
        let warnungen: Vec<String> = pruefe_plan(Some(&v), &mit)
            .into_iter()
            .map(|b| b.text)
            .collect();
        assert!(
            warnungen.iter().any(|t| t.contains("`lerntag`")),
            "{warnungen:?}"
        );
        assert!(
            warnungen.iter().any(|t| t.contains("`art` am Posten")),
            "{warnungen:?}"
        );
        mit.wochen[0].tage.insert(tag("2026-12-10"), Tagesart::Halb);
        schreiben(&v, &mit, None).unwrap();
        let nach = alle(&v).unwrap().0.remove(0).1;
        assert_eq!(nach.wochen[0].faecher[0].weitere["lerntag"], json!(2));
        assert_eq!(nach.posten().next().unwrap().weitere["art"], json!("neu"));
    }

    #[test]
    fn broken_plans_are_refused_with_every_reason() {
        let (_d, v) = vault();
        let f = fach(&v);
        let mut plan = beispiel(
            f,
            objekt(&v, "faecher/x/themen", "thema"),
            objekt(&v, "faecher/x/pruefungen", "pruefung"),
        );
        let w = &mut plan.wochen[0];
        w.ab = tag("2026-12-08");
        w.faecher[0].lerntage = 0.3;
        w.faecher[0].posten[0].lektion = Some(Id::new());
        w.faecher[0].posten[3].seite = Some(2);
        let doppelt = w.faecher[0].posten[1].clone();
        w.faecher[0].posten.push(doppelt);
        w.faecher[0].fach = Id::new();
        plan.streichen[0].posten.push(Id::new());
        let texte: Vec<String> = pruefe_plan(Some(&v), &plan)
            .into_iter()
            .map(|b| b.text)
            .collect();
        for teil in [
            "kein Montag",
            "halben Tagen",
            "mehr als ein Ziel",
            "`seite` gibt es nur",
            "zweimal im Plan",
            "den der Plan nicht hat",
            "kein Objekt vom Typ `fach`",
            "kein Objekt vom Typ `lektion`",
        ] {
            assert!(texte.iter().any(|t| t.contains(teil)), "{teil}: {texte:?}");
        }
        assert!(schreiben(&v, &plan, None).is_err());
        assert!(!v.path(ORDNER).exists());
    }

    #[test]
    fn posten_ticked_by_hand_once() {
        let (_d, v) = vault();
        let plan = beispiel(
            fach(&v),
            objekt(&v, "faecher/x/themen", "thema"),
            objekt(&v, "faecher/x/pruefungen", "pruefung"),
        );
        schreiben(&v, &plan, None).unwrap();
        let frei = plan.wochen[0].faecher[0].posten[3].id;
        assert!(posten_abhaken(&v, plan.id, Id::new()).is_err());
        posten_abhaken(&v, plan.id, frei).unwrap();
        posten_abhaken(&v, plan.id, frei).unwrap();
        let ev = log::read_all(&v.path("journal")).unwrap().events;
        assert_eq!(ev.len(), 2);
        assert_eq!(abgehakte_posten(&ev), [frei].into());
    }

    #[test]
    fn pruefe_finds_broken_files_duplicates_bad_lines_and_colours() {
        let (_d, v) = vault();
        let plan = beispiel(
            fach(&v),
            objekt(&v, "faecher/x/themen", "thema"),
            objekt(&v, "faecher/x/pruefungen", "pruefung"),
        );
        let datei = schreiben(&v, &plan, None).unwrap();
        std::fs::copy(&datei, v.path(ORDNER).join("kopie.md")).unwrap();
        std::fs::write(v.path(ORDNER).join("kaputt.md"), "---\ntyp: plan\n---\n").unwrap();
        let mut e = Event::new();
        e.insert("art".into(), "fach_pausiert".into());
        log::append(&v.path("journal"), "pc", e).unwrap();
        let fd = v.path("faecher").join("01KB6X6K0M4R0B9D6N2Q3S5T7V-e4");
        std::fs::create_dir_all(&fd).unwrap();
        let mut doc = Document::new("01KB6X6K0M4R0B9D6N2Q3S5T7V".parse().unwrap(), "fach", "E4");
        doc.set("farbe", "blau");
        frontmatter::write(&fd.join("fach.md"), &doc).unwrap();

        let (dateien, befunde) = pruefe(&v).unwrap();
        assert_eq!(dateien.len(), 2);
        let texte: Vec<String> = befunde.iter().map(|(_, b)| b.text.clone()).collect();
        for teil in [
            "nicht lesbar",
            "gibt es schon",
            "`fach_pausiert`",
            "`farbe`",
        ] {
            assert!(texte.iter().any(|t| t.contains(teil)), "{teil}: {texte:?}");
        }
    }

    /// The shape stays as `docs/format/plan.md` names it.
    #[test]
    fn plan_file_reads_as_the_format_names_it() {
        let text = "---\nid: 01KB6X6K0M4R0B9D6N2Q3S5T7V\ntyp: plan\nschema: 1\ntitel: Bis Ende Jänner\n\
wochen:\n- ab: 2026-12-07\n  tage: {2026-12-09: ganz, 2026-12-11: reise, 2026-12-12: halb}\n  faecher:\n  \
- fach: 01KB6X6K0M4R0B9D6N2Q3S5T71\n    lerntage: 1.5\n    posten:\n    \
- {id: 01KB6X6K0M4R0B9D6N2Q3S5T72, pruefung: 01KB6X6K0M4R0B9D6N2Q3S5T73, nr: '3'}\n    \
- {id: 01KB6X6K0M4R0B9D6N2Q3S5T74, datei: 01KB6X6K0M4R0B9D6N2Q3S5T75, seite: 12, text: Skript 4.2}\n\
meilensteine:\n- {tag: 2026-12-23, titel: Check, bedingung: T3 Kapitel 1–5 einmal durch}\n\
streichen:\n- {text: T4 Stufe 3, posten: [01KB6X6K0M4R0B9D6N2Q3S5T72]}\n\
hintergrund:\n  nicht_im_plan: [E4]\n---\nText\n";
        let plan = Plan::aus_dokument(&frontmatter::parse(text).unwrap()).unwrap();
        assert!(pruefe_plan(None, &plan).is_empty());
        assert_eq!(plan.wochen[0].lerntage(), 1.5);
        assert_eq!(plan.posten().count(), 2);
        assert_eq!(plan.text, "Text\n");
        assert_eq!(
            serde_json::to_value(&plan.wochen[0].faecher[0].posten[0]).unwrap(),
            json!({"id": "01KB6X6K0M4R0B9D6N2Q3S5T72", "pruefung": "01KB6X6K0M4R0B9D6N2Q3S5T73", "nr": "3"})
        );
        assert_eq!(
            (ORDNER, TYP, ART_PLAN_GEAENDERT, ART_POSTEN_ERLEDIGT),
            ("plaene", "plan", "plan_geaendert", "posten_erledigt")
        );
    }

    #[test]
    fn lesen_reads_by_id_and_refuses_broken_file() {
        let (_d, v) = vault();
        let plan = beispiel(
            fach(&v),
            objekt(&v, "faecher/x/themen", "thema"),
            objekt(&v, "faecher/x/pruefungen", "pruefung"),
        );
        assert_eq!(lesen(&v, plan.id).unwrap(), None);
        let datei = schreiben(&v, &plan, None).unwrap();
        assert_eq!(lesen(&v, plan.id).unwrap(), Some(plan.clone()));

        std::fs::write(&datei, "---\n<<<<<<< HEAD\n").unwrap();
        assert!(lesen(&v, plan.id).is_err());
    }

    #[test]
    fn pruefe_plan_rejects_empty_nr_and_non_finite_lerntage() {
        let (_d, v) = vault();
        let mut plan = beispiel(
            fach(&v),
            objekt(&v, "faecher/x/themen", "thema"),
            objekt(&v, "faecher/x/pruefungen", "pruefung"),
        );
        plan.wochen[0].faecher[0].lerntage = f64::INFINITY;
        plan.wochen[0].faecher[0].posten[1].nr = Some("   ".into());
        let texte: Vec<String> = pruefe_plan(Some(&v), &plan)
            .into_iter()
            .map(|b| b.text)
            .collect();
        assert!(
            texte.iter().any(|t| t.contains("halben Tagen")),
            "{texte:?}"
        );
        assert!(texte.iter().any(|t| t.contains("`nr`")), "{texte:?}");
    }
}
