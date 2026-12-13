//! Proposals for creating or changing a plan (`docs/versionen/v0.8.20.md`, K1): the tutor and
//! Claude over the bridge never edit `plaene/` directly. They log a proposal with before and after
//! in `journal/`; only the learner's "Übernehmen" writes the plan, and "Lassen" leaves it alone.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use chrono::{DateTime, FixedOffset, Local, SecondsFormat};
use serde::Serialize;
use serde_json::Value;

use super::auslastung::{vergleichen, PlanVergleich};
use super::{id_feld, kaputte_datei, pruefe_plan, Plan};
use crate::error::{Error, Result};
use crate::lektion::Schwere;
use crate::log::{self, Event};
use crate::{heute, Id, Vault};

/// `{art:"plan_vorschlag", vorschlag, plan, vorher?, nachher, quelle?, grund?, bedacht?, nachteile?, hinweis?}` in `journal/`.
pub const ART_PLAN_VORSCHLAG: &str = "plan_vorschlag";
/// `{art:"plan_vorschlag_uebernommen", vorschlag, plan}` in `journal/`.
pub const ART_VORSCHLAG_UEBERNOMMEN: &str = "plan_vorschlag_uebernommen";
/// `{art:"plan_vorschlag_gelassen", vorschlag, plan}` in `journal/`.
pub const ART_VORSCHLAG_GELASSEN: &str = "plan_vorschlag_gelassen";

/// Maximum characters of a reason, alternative note, or single bullet in `bedacht`/`nachteile`.
pub const MAX_GRUND_ZEICHEN: usize = 500;
/// Maximum bullets in `bedacht` or `nachteile`.
pub const MAX_PUNKTE: usize = 20;
const MAX_QUELLE_ZEICHEN: usize = 32;

/// Input for [`vorschlagen`]: the proposed full plan plus optional explanation from tutor/bridge.
#[derive(Debug, Clone, PartialEq)]
pub struct VorschlagEingabe {
    pub nachher: Plan,
    /// `tutor` or `bruecke`; `None` for the learner.
    pub quelle: Option<String>,
    pub grund: Option<String>,
    pub bedacht: Vec<String>,
    pub nachteile: Vec<String>,
    pub hinweis: Option<String>,
}

impl VorschlagEingabe {
    pub fn neu(nachher: Plan, quelle: Option<&str>) -> Self {
        Self {
            nachher,
            quelle: quelle.map(Into::into),
            grund: None,
            bedacht: Vec::new(),
            nachteile: Vec::new(),
            hinweis: None,
        }
    }
}

/// Computed state of a plan proposal (FORMAT.md rule 7: never stored, always derived from logs).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum VorschlagStatus {
    /// Waiting for the learner's decision, and the plan on disk still matches `vorher`.
    Offen,
    /// Applied to `plaene/` by the learner.
    Uebernommen,
    /// Dismissed by the learner; the plan was not changed.
    Gelassen,
    /// Never decided, but the plan on disk changed since the proposal was made: cannot be applied.
    Veraltet,
}

/// One plan proposal with its computed status and before/after comparison.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlanVorschlag {
    pub id: Id,
    pub plan: Id,
    pub am: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quelle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grund: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub bedacht: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub nachteile: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hinweis: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vorher: Option<Plan>,
    pub nachher: Plan,
    pub status: VorschlagStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entschieden_am: Option<String>,
    pub vergleich: PlanVergleich,
}

/// Logs a proposal for creating or changing a plan in `journal/` without touching `plaene/`.
/// Validates `eingabe.nachher` against the vault, captures the current plan as `vorher`, and
/// refuses no-op proposals or proposals targeting an unreadable plan file.
pub fn vorschlagen(vault: &Vault, eingabe: &VorschlagEingabe) -> Result<PlanVorschlag> {
    let fehler: Vec<String> = pruefe_plan(Some(vault), &eingabe.nachher)
        .into_iter()
        .filter(|b| b.schwere == Schwere::Fehler)
        .map(|b| b.text)
        .collect();
    if !fehler.is_empty() {
        return Err(Error::Rejected(fehler.join(" ")));
    }
    let quelle = pruefe_text(eingabe.quelle.as_deref(), MAX_QUELLE_ZEICHEN, "quelle")?;
    let grund = pruefe_text(eingabe.grund.as_deref(), MAX_GRUND_ZEICHEN, "grund")?;
    let hinweis = pruefe_text(eingabe.hinweis.as_deref(), MAX_GRUND_ZEICHEN, "hinweis")?;
    let bedacht = pruefe_liste(&eingabe.bedacht, "bedacht")?;
    let nachteile = pruefe_liste(&eingabe.nachteile, "nachteile")?;

    let vorher = super::lesen(vault, eingabe.nachher.id)?;
    if vorher.as_ref() == Some(&eingabe.nachher) {
        return Err(Error::Rejected(
            "Der Vorschlag ändert nichts am Plan.".into(),
        ));
    }

    let id = Id::new();
    // Seconds, matching `log::append` for `journal/` so same-second events keep write order.
    let am = Local::now().to_rfc3339_opts(SecondsFormat::Secs, false);
    let json = |p: &Plan| serde_json::to_value(p).map_err(|e| Error::InvalidObject(e.to_string()));

    let mut e = Event::new();
    e.insert("art".into(), ART_PLAN_VORSCHLAG.into());
    e.insert("t".into(), am.clone().into());
    e.insert("vorschlag".into(), id.to_string().into());
    e.insert("plan".into(), eingabe.nachher.id.to_string().into());
    if let Some(v) = &vorher {
        e.insert("vorher".into(), json(v)?);
    }
    e.insert("nachher".into(), json(&eingabe.nachher)?);
    if let Some(q) = &quelle {
        e.insert("quelle".into(), q.clone().into());
    }
    if let Some(g) = &grund {
        e.insert("grund".into(), g.clone().into());
    }
    if !bedacht.is_empty() {
        e.insert("bedacht".into(), bedacht.clone().into());
    }
    if !nachteile.is_empty() {
        e.insert("nachteile".into(), nachteile.clone().into());
    }
    if let Some(h) = &hinweis {
        e.insert("hinweis".into(), h.clone().into());
    }
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;

    let vergleich = vergleichen(vorher.as_ref(), &eingabe.nachher);
    Ok(PlanVorschlag {
        id,
        plan: eingabe.nachher.id,
        am,
        quelle,
        grund,
        bedacht,
        nachteile,
        hinweis,
        vorher,
        nachher: eingabe.nachher.clone(),
        status: VorschlagStatus::Offen,
        entschieden_am: None,
        vergleich,
    })
}

/// Every readable plan proposal from `journal/`, sorted by proposal ID (oldest first), with
/// computed status and before/after comparison.
pub fn vorschlaege(vault: &Vault) -> Result<Vec<PlanVorschlag>> {
    let (plaene, kaputt) = super::alle(vault)?;
    let aktuell: HashMap<Id, Plan> = plaene.into_iter().map(|(_, p)| (p.id, p)).collect();
    let events_log = log::read_shared(&vault.path("journal"))?;
    let events = &events_log.events;

    let mut roh: BTreeMap<Id, RohVorschlag> = BTreeMap::new();
    for e in events {
        if let Some(r) = vorschlag_aus_event(e) {
            roh.entry(r.id).or_insert(r);
        }
    }

    // Order decisions by timestamp (log position as tiebreaker) so multi-device sync is deterministic.
    struct Entscheid {
        t: Option<DateTime<FixedOffset>>,
        idx: usize,
        vorschlag: Id,
        uebernommen: bool,
        am: String,
    }
    let mut entscheide: Vec<Entscheid> = Vec::new();
    for (idx, e) in events.iter().enumerate() {
        let Some((uebernommen, vorschlag, pid, am)) = entscheid_aus_event(e) else {
            continue;
        };
        if roh.get(&vorschlag).is_some_and(|r| r.plan == pid) {
            let t = DateTime::parse_from_rfc3339(&am).ok();
            entscheide.push(Entscheid {
                t,
                idx,
                vorschlag,
                uebernommen,
                am,
            });
        }
    }
    entscheide.sort_by(|a, b| a.t.cmp(&b.t).then(a.idx.cmp(&b.idx)));

    let mut entschieden: HashMap<Id, (VorschlagStatus, String)> = HashMap::new();
    for e in entscheide {
        // An acceptance already wrote `plaene/`, so a later dismissal from an unsynced device
        // must never override it.
        if matches!(
            entschieden.get(&e.vorschlag),
            Some((VorschlagStatus::Uebernommen, _))
        ) {
            continue;
        }
        let st = if e.uebernommen {
            VorschlagStatus::Uebernommen
        } else {
            VorschlagStatus::Gelassen
        };
        entschieden.insert(e.vorschlag, (st, e.am));
    }

    Ok(roh
        .into_values()
        .map(|r| {
            let (status, entschieden_am) = match entschieden.remove(&r.id) {
                Some((st, am)) => (st, Some(am)),
                None => {
                    let passt = kaputte_datei(&kaputt, r.plan).is_none()
                        && aktuell.get(&r.plan) == r.vorher.as_ref();
                    let st = if passt {
                        VorschlagStatus::Offen
                    } else {
                        VorschlagStatus::Veraltet
                    };
                    (st, None)
                }
            };
            let vergleich = vergleichen(r.vorher.as_ref(), &r.nachher);
            PlanVorschlag {
                id: r.id,
                plan: r.plan,
                am: r.am,
                quelle: r.quelle,
                grund: r.grund,
                bedacht: r.bedacht,
                nachteile: r.nachteile,
                hinweis: r.hinweis,
                vorher: r.vorher,
                nachher: r.nachher,
                status,
                entschieden_am,
                vergleich,
            }
        })
        .collect())
}

/// Only currently open (applicable) proposals.
pub fn offene_vorschlaege(vault: &Vault) -> Result<Vec<PlanVorschlag>> {
    Ok(vorschlaege(vault)?
        .into_iter()
        .filter(|v| v.status == VorschlagStatus::Offen)
        .collect())
}

/// One proposal by its ID.
pub fn vorschlag_lesen(vault: &Vault, vorschlag_id: Id) -> Result<Option<PlanVorschlag>> {
    Ok(vorschlaege(vault)?
        .into_iter()
        .find(|v| v.id == vorschlag_id))
}

/// Applies an open proposal: checks that the plan on disk has not changed since the proposal was
/// created ("first writer wins"), writes the plan atomically via [`super::schreiben`] (which also
/// re-validates all references and logs `plan_geaendert`), then logs `plan_vorschlag_uebernommen`.
pub fn vorschlag_uebernehmen(vault: &Vault, vorschlag_id: Id) -> Result<PathBuf> {
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    let v = vorschlag_lesen(vault, vorschlag_id)?
        .ok_or_else(|| Error::Rejected("Diesen Vorschlag gibt es nicht.".into()))?;
    match v.status {
        VorschlagStatus::Uebernommen => {
            return Err(Error::Rejected(
                "Dieser Vorschlag wurde schon übernommen.".into(),
            ));
        }
        VorschlagStatus::Gelassen => {
            return Err(Error::Rejected(
                "Dieser Vorschlag wurde schon verworfen.".into(),
            ));
        }
        VorschlagStatus::Offen | VorschlagStatus::Veraltet => {}
    }
    let aktuell = super::lesen(vault, v.plan)?;
    if v.status == VorschlagStatus::Veraltet || aktuell != v.vorher {
        return Err(Error::Rejected(
            "Der Plan wurde seit diesem Vorschlag geändert.".into(),
        ));
    }
    let datei = super::schreiben_gesperrt(vault, &v.nachher, v.quelle.as_deref())?;
    entscheid_schreiben(vault, ART_VORSCHLAG_UEBERNOMMEN, v.id, v.plan)?;
    Ok(datei)
}

/// Dismisses an open or stale proposal without touching `plaene/`.
pub fn vorschlag_lassen(vault: &Vault, vorschlag_id: Id) -> Result<()> {
    let v = vorschlag_lesen(vault, vorschlag_id)?
        .ok_or_else(|| Error::Rejected("Diesen Vorschlag gibt es nicht.".into()))?;
    match v.status {
        VorschlagStatus::Uebernommen => {
            return Err(Error::Rejected(
                "Dieser Vorschlag wurde schon übernommen.".into(),
            ));
        }
        VorschlagStatus::Gelassen => {
            return Err(Error::Rejected(
                "Dieser Vorschlag wurde schon verworfen.".into(),
            ));
        }
        VorschlagStatus::Offen | VorschlagStatus::Veraltet => {}
    }
    entscheid_schreiben(vault, ART_VORSCHLAG_GELASSEN, v.id, v.plan)
}

fn entscheid_schreiben(vault: &Vault, art: &str, vorschlag: Id, plan: Id) -> Result<()> {
    let mut e = Event::new();
    e.insert("art".into(), art.into());
    e.insert(
        "t".into(),
        Local::now()
            .to_rfc3339_opts(SecondsFormat::Secs, false)
            .into(),
    );
    e.insert("vorschlag".into(), vorschlag.to_string().into());
    e.insert("plan".into(), plan.to_string().into());
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

struct RohVorschlag {
    id: Id,
    plan: Id,
    am: String,
    quelle: Option<String>,
    grund: Option<String>,
    bedacht: Vec<String>,
    nachteile: Vec<String>,
    hinweis: Option<String>,
    vorher: Option<Plan>,
    nachher: Plan,
}

fn vorschlag_aus_event(e: &Event) -> Option<RohVorschlag> {
    if e.get("art").and_then(Value::as_str) != Some(ART_PLAN_VORSCHLAG) {
        return None;
    }
    let id = id_feld(e, "vorschlag")?;
    let plan = id_feld(e, "plan")?;
    let am = e.get("t").and_then(Value::as_str)?.to_string();
    let nachher: Plan = serde_json::from_value(e.get("nachher")?.clone()).ok()?;
    if nachher.id != plan {
        return None;
    }
    let vorher = match e.get("vorher") {
        None | Some(Value::Null) => None,
        Some(v) => {
            let p: Plan = serde_json::from_value(v.clone()).ok()?;
            if p.id != plan {
                return None;
            }
            Some(p)
        }
    };
    let text = |k: &str| {
        e.get(k)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    let liste = |k: &str| -> Vec<String> {
        e.get(k)
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default()
    };
    Some(RohVorschlag {
        id,
        plan,
        am,
        quelle: text("quelle"),
        grund: text("grund"),
        bedacht: liste("bedacht"),
        nachteile: liste("nachteile"),
        hinweis: text("hinweis"),
        vorher,
        nachher,
    })
}

fn entscheid_aus_event(e: &Event) -> Option<(bool, Id, Id, String)> {
    let uebernommen = match e.get("art").and_then(Value::as_str)? {
        ART_VORSCHLAG_UEBERNOMMEN => true,
        ART_VORSCHLAG_GELASSEN => false,
        _ => return None,
    };
    let vid = id_feld(e, "vorschlag")?;
    let pid = id_feld(e, "plan")?;
    let am = e.get("t").and_then(Value::as_str)?.to_string();
    Some((uebernommen, vid, pid, am))
}

pub(super) fn journal_fehler(e: &Event) -> Option<String> {
    let art = e.get("art").and_then(Value::as_str)?;
    let ohne = |k: &str| {
        id_feld(e, k)
            .is_none()
            .then(|| format!("`{k}` ist keine ID"))
    };
    match art {
        ART_PLAN_VORSCHLAG => ohne("vorschlag")
            .or_else(|| ohne("plan"))
            .or_else(|| {
                let plan = id_feld(e, "plan")?;
                match e
                    .get("nachher")
                    .and_then(|n| serde_json::from_value::<Plan>(n.clone()).ok())
                {
                    None => Some("`nachher` ist kein Plan".into()),
                    Some(p) if p.id != plan => Some("`nachher.id` passt nicht zu `plan`".into()),
                    Some(_) => None,
                }
            })
            .or_else(|| {
                let plan = id_feld(e, "plan")?;
                match e.get("vorher") {
                    None | Some(Value::Null) => None,
                    Some(v) => match serde_json::from_value::<Plan>(v.clone()).ok() {
                        None => Some("`vorher` ist kein Plan".into()),
                        Some(p) if p.id != plan => Some("`vorher.id` passt nicht zu `plan`".into()),
                        Some(_) => None,
                    },
                }
            }),
        ART_VORSCHLAG_UEBERNOMMEN | ART_VORSCHLAG_GELASSEN => {
            ohne("vorschlag").or_else(|| ohne("plan"))
        }
        _ => None,
    }
}

fn pruefe_text(wert: Option<&str>, max: usize, feld: &str) -> Result<Option<String>> {
    let Some(t) = wert.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if t.chars().count() > max {
        return Err(Error::Rejected(format!(
            "`{feld}` hat höchstens {max} Zeichen."
        )));
    }
    Ok(Some(t.to_string()))
}

fn pruefe_liste(werte: &[String], feld: &str) -> Result<Vec<String>> {
    let mut aus = Vec::new();
    for w in werte {
        let t = w.trim();
        if t.is_empty() {
            continue;
        }
        if t.chars().count() > MAX_GRUND_ZEICHEN {
            return Err(Error::Rejected(format!(
                "Ein Eintrag in `{feld}` hat höchstens {MAX_GRUND_ZEICHEN} Zeichen."
            )));
        }
        aus.push(t.to_string());
    }
    if aus.len() > MAX_PUNKTE {
        return Err(Error::Rejected(format!(
            "`{feld}` hat höchstens {MAX_PUNKTE} Einträge."
        )));
    }
    Ok(aus)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter::{self, Document};
    use crate::log;
    use crate::plan::{
        self, AuslastungsLage, FachWoche, Hintergrund, Meilenstein, Posten, PostenAenderung,
        Streichschritt, Tagesart, Weitere, Woche,
    };
    use chrono::NaiveDate;
    use serde_json::json;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn fach(v: &Vault, name: &str) -> Id {
        let id = Id::new();
        let d = v.path("faecher").join(format!("{id}-{name}"));
        std::fs::create_dir_all(&d).unwrap();
        frontmatter::write(&d.join("fach.md"), &Document::new(id, "fach", name)).unwrap();
        id
    }

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn posten(text: &str) -> Posten {
        Posten {
            id: Id::new(),
            thema: None,
            lektion: None,
            pruefung: None,
            nr: None,
            datei: None,
            seite: None,
            text: Some(text.into()),
            tag: None,
            farbe: None,
            zeichen: None,
            weitere: Weitere::new(),
        }
    }

    fn beispiel_plan(t3: Id, t4: Id) -> Plan {
        let p_t3 = posten("T3 Kap 3");
        let p_t4 = posten("Gas im Potential");
        let streich_id = p_t4.id;
        Plan {
            id: Id::new(),
            titel: "Bis Ende Jänner".into(),
            wochen: vec![
                Woche {
                    ab: tag("2026-12-14"),
                    titel: Some("Vor Weihnachten".into()),
                    tage: [
                        (tag("2026-12-14"), Tagesart::Ganz),
                        (tag("2026-12-15"), Tagesart::Ganz),
                        (tag("2026-12-16"), Tagesart::Halb),
                        (tag("2026-12-18"), Tagesart::Ganz),
                    ]
                    .into(),
                    faecher: vec![
                        FachWoche {
                            fach: t3,
                            lerntage: 2.5,
                            posten: vec![p_t3],
                            weitere: Weitere::new(),
                        },
                        FachWoche {
                            fach: t4,
                            lerntage: 1.0,
                            posten: vec![p_t4],
                            weitere: Weitere::new(),
                        },
                    ],
                    weitere: Weitere::new(),
                },
                Woche {
                    ab: tag("2027-01-04"),
                    titel: Some("Erste Jännerwoche".into()),
                    tage: [
                        (tag("2027-01-04"), Tagesart::Ganz),
                        (tag("2027-01-05"), Tagesart::Ganz),
                        (tag("2027-01-06"), Tagesart::Ganz),
                        (tag("2027-01-07"), Tagesart::Ganz),
                    ]
                    .into(),
                    faecher: vec![FachWoche {
                        fach: t4,
                        lerntage: 2.0,
                        posten: vec![],
                        weitere: Weitere::new(),
                    }],
                    weitere: Weitere::new(),
                },
            ],
            meilensteine: vec![Meilenstein {
                tag: tag("2026-12-23"),
                titel: "Check".into(),
                bedingung: Some("T3 Kap 1–5 durch".into()),
                weitere: Weitere::new(),
            }],
            streichen: vec![Streichschritt {
                text: "T4 Stufe 3".into(),
                posten: vec![streich_id],
                weitere: Weitere::new(),
            }],
            hintergrund: Hintergrund {
                nicht_im_plan: vec!["E4 (pausiert)".into()],
                beruht_auf: vec!["Ein Lerntag sind 5 bis 6 Stunden.".into()],
                regeln: vec!["Zuerst auf Kosten von T4.".into()],
                weitere: Weitere::new(),
            },
            text: "Notiz.\n".into(),
        }
    }

    /// Testpunkt 1: Claude proposes a new plan via the bridge; nothing is written until accepted.
    #[test]
    fn propose_and_apply_new_plan_from_bridge() {
        let (_d, v) = vault();
        let p = beispiel_plan(fach(&v, "t3"), fach(&v, "t4"));

        let mut eingabe = VorschlagEingabe::neu(p.clone(), Some("bruecke"));
        eingabe.grund = Some("Erster Semesterplan bis Ende Jänner".into());
        eingabe.bedacht = vec!["E4 pausiert und weggelassen.".into()];
        eingabe.nachteile = vec!["Woche vor Weihnachten ohne Puffer.".into()];

        let angelegt = vorschlagen(&v, &eingabe).unwrap();
        assert_eq!(angelegt.plan, p.id);
        assert_eq!(angelegt.status, VorschlagStatus::Offen);
        assert!(angelegt.vorher.is_none());
        assert!(angelegt.vergleich.neu);
        assert_eq!(angelegt.quelle.as_deref(), Some("bruecke"));
        // Plan file does not exist yet!
        assert!(plan::alle(&v).unwrap().0.is_empty());
        assert_eq!(offene_vorschlaege(&v).unwrap().len(), 1);

        let datei = vorschlag_uebernehmen(&v, angelegt.id).unwrap();
        assert!(datei.exists());
        assert_eq!(plan::lesen(&v, p.id).unwrap(), Some(p.clone()));
        assert!(offene_vorschlaege(&v).unwrap().is_empty());

        let gelesen = vorschlag_lesen(&v, angelegt.id).unwrap().unwrap();
        assert_eq!(gelesen.status, VorschlagStatus::Uebernommen);
        assert!(gelesen.entschieden_am.is_some());

        // Journal records proposal, plan_geaendert with quelle=bruecke, and acceptance.
        let ev = log::read_all(&v.path("journal")).unwrap().events;
        assert_eq!(ev.len(), 3);
        assert_eq!(ev[0]["art"], ART_PLAN_VORSCHLAG);
        assert_eq!(ev[1]["art"], plan::ART_PLAN_GEAENDERT);
        assert_eq!(ev[1]["quelle"], "bruecke");
        assert_eq!(ev[1].get("vorher"), None);
        assert_eq!(ev[2]["art"], ART_VORSCHLAG_UEBERNOMMEN);

        // Applying or dismissing again is refused.
        assert!(vorschlag_uebernehmen(&v, angelegt.id).is_err());
        assert!(vorschlag_lassen(&v, angelegt.id).is_err());
    }

    /// Testpunkt 12: Tutor proposes changing a day and shifting posten; preview shows load & diff.
    #[test]
    fn propose_modify_and_apply_existing_plan() {
        let (_d, v) = vault();
        let t3 = fach(&v, "t3");
        let t4 = fach(&v, "t4");
        let alt = beispiel_plan(t3, t4);
        let datei = plan::schreiben(&v, &alt, None).unwrap();
        let mut doc = frontmatter::read(&datei).unwrap();
        doc.set("eigenes", "bleibt");
        frontmatter::write(&datei, &doc).unwrap();

        let mut neu = alt.clone();
        let verschoben = neu.wochen[0].faecher[1].posten.remove(0);
        neu.wochen[0]
            .tage
            .insert(tag("2026-12-18"), Tagesart::Reise);
        neu.wochen[0].faecher.remove(1);
        neu.wochen[1].faecher[0].lerntage = 3.0;
        neu.wochen[1].faecher[0].posten.push(verschoben.clone());

        let mut eingabe = VorschlagEingabe::neu(neu.clone(), Some("tutor"));
        eingabe.grund = Some("Freitag, 18., Heimfahrt: ein Lerntag fällt weg.".into());
        eingabe.hinweis = Some("Alternativ Sa 19. halb nehmen.".into());

        let prop = vorschlagen(&v, &eingabe).unwrap();
        assert_eq!(prop.vorher.as_ref(), Some(&alt));
        assert_eq!(
            prop.vergleich.wochen[0]
                .ohne_aenderung
                .as_ref()
                .unwrap()
                .lage,
            AuslastungsLage::Ueberbucht
        );
        assert_eq!(
            prop.vergleich.wochen[0]
                .ohne_aenderung
                .as_ref()
                .unwrap()
                .zu_viel,
            1.0
        );
        assert_eq!(
            prop.vergleich.posten,
            vec![PostenAenderung::Verschoben {
                von_woche: tag("2026-12-14"),
                von_fach: t4,
                nach_woche: tag("2027-01-04"),
                nach_fach: t4,
                posten: verschoben,
                inhalt_geaendert: false,
            }]
        );
        // Before accepting, the old plan is still on disk.
        assert_eq!(plan::lesen(&v, alt.id).unwrap(), Some(alt.clone()));

        vorschlag_uebernehmen(&v, prop.id).unwrap();
        assert_eq!(plan::lesen(&v, alt.id).unwrap(), Some(neu));
        // Hand-written frontmatter key survived.
        assert_eq!(
            frontmatter::read(&datei).unwrap().get_str("eigenes"),
            Some("bleibt")
        );
    }

    /// Testpunkt 13: Dismissing ("Lassen") leaves the plan completely untouched.
    #[test]
    fn dismiss_proposal_leaves_plan_untouched() {
        let (_d, v) = vault();
        let alt = beispiel_plan(fach(&v, "t3"), fach(&v, "t4"));
        plan::schreiben(&v, &alt, None).unwrap();

        let mut neu = alt.clone();
        neu.titel = "Verworfen".into();
        let prop = vorschlagen(&v, &VorschlagEingabe::neu(neu, Some("tutor"))).unwrap();

        vorschlag_lassen(&v, prop.id).unwrap();
        assert_eq!(plan::lesen(&v, alt.id).unwrap(), Some(alt));
        assert!(offene_vorschlaege(&v).unwrap().is_empty());
        assert_eq!(
            vorschlag_lesen(&v, prop.id).unwrap().unwrap().status,
            VorschlagStatus::Gelassen
        );
        assert!(vorschlag_uebernehmen(&v, prop.id).is_err());
        assert!(vorschlag_lassen(&v, prop.id).is_err());

        let ev = log::read_all(&v.path("journal")).unwrap().events;
        assert_eq!(
            ev.iter()
                .filter(|e| e["art"] == plan::ART_PLAN_GEAENDERT)
                .count(),
            1
        );
        assert_eq!(ev.last().unwrap()["art"], ART_VORSCHLAG_GELASSEN);
    }

    /// First writer wins: once another change lands on the plan, older open proposals become stale.
    #[test]
    fn concurrent_plan_change_marks_proposal_stale_and_blocks_apply() {
        let (_d, v) = vault();
        let a = beispiel_plan(fach(&v, "t3"), fach(&v, "t4"));
        plan::schreiben(&v, &a, None).unwrap();

        let mut b = a.clone();
        b.titel = "Variante B".into();
        let mut c = a.clone();
        c.titel = "Variante C".into();

        let v1 = vorschlagen(&v, &VorschlagEingabe::neu(b, Some("bruecke"))).unwrap();
        let v2 = vorschlagen(&v, &VorschlagEingabe::neu(c.clone(), Some("tutor"))).unwrap();
        assert_eq!(offene_vorschlaege(&v).unwrap().len(), 2);

        vorschlag_uebernehmen(&v, v2.id).unwrap();
        assert_eq!(plan::lesen(&v, a.id).unwrap(), Some(c.clone()));
        assert!(offene_vorschlaege(&v).unwrap().is_empty());

        let v1_jetzt = vorschlag_lesen(&v, v1.id).unwrap().unwrap();
        assert_eq!(v1_jetzt.status, VorschlagStatus::Veraltet);
        // Applying a stale proposal must fail and keep C intact.
        assert!(vorschlag_uebernehmen(&v, v1.id).is_err());
        assert_eq!(plan::lesen(&v, a.id).unwrap(), Some(c));
        // Dismissing a stale proposal is allowed.
        vorschlag_lassen(&v, v1.id).unwrap();
        assert_eq!(
            vorschlag_lesen(&v, v1.id).unwrap().unwrap().status,
            VorschlagStatus::Gelassen
        );
    }

    #[test]
    fn invalid_noop_broken_and_missing_target_proposals_are_refused() {
        let (_d, v) = vault();
        let t3 = fach(&v, "t3");
        let t4 = fach(&v, "t4");
        let p = beispiel_plan(t3, t4);

        // Invalid plan (non-Monday) refused before writing any log.
        let mut kaputt_plan = p.clone();
        kaputt_plan.wochen[0].ab = tag("2026-12-15");
        assert!(vorschlagen(&v, &VorschlagEingabe::neu(kaputt_plan, Some("tutor"))).is_err());
        assert!(log::read_all(&v.path("journal")).unwrap().events.is_empty());

        // Overlong reason refused.
        let mut lang = VorschlagEingabe::neu(p.clone(), Some("tutor"));
        lang.grund = Some("x".repeat(MAX_GRUND_ZEICHEN + 1));
        assert!(vorschlagen(&v, &lang).is_err());

        // Write plan, then a no-op proposal is refused.
        let datei = plan::schreiben(&v, &p, None).unwrap();
        assert!(vorschlagen(&v, &VorschlagEingabe::neu(p.clone(), Some("tutor"))).is_err());

        // Valid proposal created while plan is intact.
        let mut neu = p.clone();
        neu.titel = "Geändert".into();
        let prop = vorschlagen(&v, &VorschlagEingabe::neu(neu.clone(), Some("tutor"))).unwrap();

        // Sync conflict breaks plan file: applying and proposing both fail safely.
        let sicherung = std::fs::read_to_string(&datei).unwrap();
        std::fs::write(&datei, "---\n<<<<<<< HEAD\n").unwrap();
        assert!(vorschlagen(&v, &VorschlagEingabe::neu(neu, Some("tutor"))).is_err());
        assert!(vorschlag_uebernehmen(&v, prop.id).is_err());
        assert_eq!(
            std::fs::read_to_string(&datei).unwrap(),
            "---\n<<<<<<< HEAD\n"
        );

        // Restore file, then delete subject t4: applying fails and proposal stays open!
        std::fs::write(&datei, sicherung).unwrap();
        std::fs::remove_dir_all(v.path("faecher").join(format!("{t4}-t4"))).unwrap();
        assert!(vorschlag_uebernehmen(&v, prop.id).is_err());
        assert_eq!(
            vorschlag_lesen(&v, prop.id).unwrap().unwrap().status,
            VorschlagStatus::Offen
        );
    }

    #[test]
    fn pruefe_warns_on_broken_proposal_journal_lines() {
        let (_d, v) = vault();
        for bad in [
            json!({"art": ART_PLAN_VORSCHLAG, "vorschlag": Id::new().to_string(), "plan": Id::new().to_string()}),
            json!({"art": ART_VORSCHLAG_UEBERNOMMEN, "vorschlag": "keine-id", "plan": Id::new().to_string()}),
            json!({"art": ART_VORSCHLAG_GELASSEN, "vorschlag": Id::new().to_string()}),
        ] {
            log::append(&v.path("journal"), "pc", bad.as_object().unwrap().clone()).unwrap();
        }
        assert!(vorschlaege(&v).unwrap().is_empty());
        let (_, befunde) = plan::pruefe(&v).unwrap();
        let texte: Vec<String> = befunde.into_iter().map(|(_, b)| b.text).collect();
        for art in [
            ART_PLAN_VORSCHLAG,
            ART_VORSCHLAG_UEBERNOMMEN,
            ART_VORSCHLAG_GELASSEN,
        ] {
            assert!(texte.iter().any(|t| t.contains(art)), "{art}: {texte:?}");
        }
    }

    /// Multi-device sync: an acceptance already wrote `plaene/`, so it must beat a dismissal
    /// regardless of whether the dismissal has an earlier or later timestamp.
    #[test]
    fn multi_device_decisions_keep_uebernommen_in_both_orders() {
        let (_d, v) = vault();
        let alt = beispiel_plan(fach(&v, "t3"), fach(&v, "t4"));
        plan::schreiben(&v, &alt, None).unwrap();

        let mut neu1 = alt.clone();
        neu1.titel = "Variante 1".into();
        let p1 = vorschlagen(&v, &VorschlagEingabe::neu(neu1, Some("tutor"))).unwrap();

        let mut neu2 = alt.clone();
        neu2.titel = "Variante 2".into();
        let p2 = vorschlagen(&v, &VorschlagEingabe::neu(neu2, Some("tutor"))).unwrap();

        let entscheid = |art: &str, vid: Id, t: &str| {
            let mut e = Event::new();
            e.insert("art".into(), art.into());
            e.insert("t".into(), t.into());
            e.insert("vorschlag".into(), vid.to_string().into());
            e.insert("plan".into(), alt.id.to_string().into());
            e
        };

        // Case 1: PC accepts at 10:00, unsynced laptop dismisses at 10:05.
        log::append(
            &v.path("journal"),
            "pc",
            entscheid(
                ART_VORSCHLAG_UEBERNOMMEN,
                p1.id,
                "2026-12-10T10:00:00+01:00",
            ),
        )
        .unwrap();
        log::append(
            &v.path("journal"),
            "laptop",
            entscheid(ART_VORSCHLAG_GELASSEN, p1.id, "2026-12-10T10:05:00+01:00"),
        )
        .unwrap();

        // Case 2: Laptop dismisses at 10:00, unsynced PC accepts at 10:05.
        log::append(
            &v.path("journal"),
            "laptop",
            entscheid(ART_VORSCHLAG_GELASSEN, p2.id, "2026-12-10T10:00:00+01:00"),
        )
        .unwrap();
        log::append(
            &v.path("journal"),
            "pc",
            entscheid(
                ART_VORSCHLAG_UEBERNOMMEN,
                p2.id,
                "2026-12-10T10:05:00+01:00",
            ),
        )
        .unwrap();

        let r1 = vorschlag_lesen(&v, p1.id).unwrap().unwrap();
        assert_eq!(r1.status, VorschlagStatus::Uebernommen);
        assert_eq!(
            r1.entschieden_am.as_deref(),
            Some("2026-12-10T10:00:00+01:00")
        );

        let r2 = vorschlag_lesen(&v, p2.id).unwrap().unwrap();
        assert_eq!(r2.status, VorschlagStatus::Uebernommen);
        assert_eq!(
            r2.entschieden_am.as_deref(),
            Some("2026-12-10T10:05:00+01:00")
        );
    }

    #[test]
    fn concurrent_vorschlag_uebernehmen_allows_only_one_winner() {
        let (_d, v) = vault();
        let a = beispiel_plan(fach(&v, "t3"), fach(&v, "t4"));
        plan::schreiben(&v, &a, None).unwrap();

        let mut b = a.clone();
        b.titel = "Variante B".into();
        let mut c = a.clone();
        c.titel = "Variante C".into();
        let v1 = vorschlagen(&v, &VorschlagEingabe::neu(b, Some("tutor"))).unwrap();
        let v2 = vorschlagen(&v, &VorschlagEingabe::neu(c, Some("bruecke"))).unwrap();

        let (v_a, v_b) = (v.clone(), v.clone());
        let t1 = std::thread::spawn(move || vorschlag_uebernehmen(&v_a, v1.id));
        let t2 = std::thread::spawn(move || vorschlag_uebernehmen(&v_b, v2.id));
        let ok = [t1.join().unwrap().is_ok(), t2.join().unwrap().is_ok()]
            .into_iter()
            .filter(|x| *x)
            .count();
        assert_eq!(ok, 1, "genau ein konkurrierender Vorschlag darf gewinnen");
        let angenommen = vorschlaege(&v)
            .unwrap()
            .into_iter()
            .filter(|x| x.status == VorschlagStatus::Uebernommen)
            .count();
        assert_eq!(angenommen, 1);
    }
}
