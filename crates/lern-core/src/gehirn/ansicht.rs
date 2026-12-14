//! What the view "Gehirn" of the app shows, in one piece.
//!
//! The answers to "What do I need for X?" and "What depends on X?" come along for every node,
//! so a click needs no further read of the vault and the app computes nothing itself.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Value};

use super::lernstand::{KantenStand, KettenStand, KnotenStand, Lernstand, ThemaStand, WbKontext};
use super::{Baum, Beherrschung, Gehirn, Knoten, Quelle};
use crate::bretter::protokoll;
use crate::dateien;
use crate::error::{Error, Result};
use crate::karten;
use crate::notizen;
use crate::objekte::{self, Objekt, Typ};
use crate::steuerung;
use crate::uebersicht::{self, FachZeile};
use crate::zuruecksetzen::{self, Sicht};
use crate::{Id, Vault};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnThema.ts"))]
pub struct GehirnThema {
    pub id: String,
    pub titel: String,
    pub nr: Option<String>,
    pub kapitel: Option<u32>,
    pub kapitel_titel: Option<String>,
}

/// A subject with its topics, both in the order of the overview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnFach.ts"))]
pub struct GehirnFach {
    pub id: String,
    pub titel: String,
    pub kurz: Option<String>,
    pub themen: Vec<GehirnThema>,
    /// A field outside university, see [`FachZeile::gebiet`].
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub gebiet: bool,
}

/// One line of "What do I need for X?", in reading order of the tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnVoraussetzung.ts"))]
pub struct GehirnVoraussetzung {
    pub knoten: Id,
    /// 1 for a direct premise of X.
    pub ebene: u32,
    /// Which justification of the parent this line belongs to. Lines with the same number
    /// hold together, different numbers are alternatives.
    pub begruendung: u32,
    /// Already expanded further up (or closes a cycle), so it has no lines of its own here.
    pub schon_genannt: bool,
}

/// Where a node can be learned or looked up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnVerweis.ts"))]
pub enum GehirnVerweis {
    Schritt {
        lektion: Id,
        lektion_titel: String,
        thema: Option<Id>,
        schritt: String,
        schritt_titel: String,
    },
    Lektion {
        lektion: Id,
        lektion_titel: String,
        thema: Option<Id>,
    },
    /// A page of a PDF. `datei`: the file is on this device and can be opened.
    Seite {
        quelle: Id,
        titel: Option<String>,
        seite: u32,
        datei: bool,
    },
    /// An origin with no place to go to (a tutor session, LearnHarness, unknown text).
    Herkunft { text: String },
}

/// A task that practises a node. An exam kept back has none: its lessons show what it asks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnAufgabe.ts"))]
pub struct GehirnAufgabe {
    pub lektion: Id,
    pub titel: String,
    pub thema: Option<Id>,
}

/// A note that names a node, in its frontmatter or with a link in its text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnNotiz.ts"))]
pub struct GehirnNotiz {
    pub id: Id,
    pub titel: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnKnoten.ts"))]
pub struct GehirnKnoten {
    pub id: Id,
    pub titel: String,
    pub art: Option<String>,
    pub aussage: Option<String>,
    pub aliase: Vec<String>,
    /// A statement of the knowledge layer. Exercises are not: they stay out of the cloud.
    pub wissen: bool,
    /// The node's subject, or that of its topic. `None` if neither is known.
    pub fach: Option<String>,
    /// The first known topic within that subject: the place of the node in the graph.
    pub thema: Option<String>,
    pub tiefe: u32,
    pub beherrschung: Beherrschung,
    /// How firmly it is held, from all the logs (layer 2).
    pub stand: KnotenStand,
    /// Premise sets as in [`Knoten::folgt_aus`].
    pub folgt_aus: Vec<Vec<Id>>,
    /// In both directions, `verwechselbar_mit` is undirected.
    pub verwechselbar: Vec<Id>,
    pub voraussetzungen: Vec<GehirnVoraussetzung>,
    /// Nearest conclusions first.
    pub haengt_an: Vec<Id>,
    /// Never a lesson of an exam kept back.
    pub verweise: Vec<GehirnVerweis>,
    /// Notes that name the node, in the order of the notes.
    pub notizen: Vec<GehirnNotiz>,
    /// A card of this node is in today's round. One that waits for stage A never is.
    pub wiederholen: bool,
    /// The first task that names the node.
    pub aufgabe: Option<GehirnAufgabe>,
}

/// One whiteboard plan (lesson or exercise) in the brain view, with its sources ("womit gelernt")
/// so the learner can inspect it and reassign its topic in one click.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnEintrag.ts"))]
pub struct GehirnEintrag {
    pub plan: String,
    pub titel: String,
    /// Day of its `wb_plan` (`YYYY-MM-DD`), so two entries of the same sheet can be told apart.
    pub datum: String,
    /// Subject ID of the plan's Cortex, if any; restricts topic reassignment to this Cortex.
    pub fach: Option<String>,
    /// Fixed topic ID (after any `wb_thema` override), or `None` ("ohne Thema").
    pub thema: Option<Id>,
    /// Where it was learned: file name and section/page, e.g. `"Skriptum · S. 38–46"`, `"Blatt 5.pdf"`.
    pub quellen: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnAnsicht.ts"))]
pub struct GehirnAnsicht {
    pub faecher: Vec<GehirnFach>,
    /// Sorted by ID, so the layout does not depend on the order of the files.
    pub knoten: Vec<GehirnKnoten>,
    /// Cycles of `folgt_aus`, as in [`Gehirn::zyklen`].
    pub zirkel: Vec<Vec<Id>>,
    /// The lines between statements, with their strength.
    pub kanten: Vec<KantenStand>,
    pub ketten: Vec<KettenStand>,
    pub themen: Vec<ThemaStand>,
    /// Whiteboard plans, newest first, for "Gelernt mit" and one-click topic reassignment.
    pub eintraege: Vec<GehirnEintrag>,
}

/// A source page as the brain needs it: the title and whether the PDF is on this device.
struct QuelleKurz {
    titel: Option<String>,
    datei: bool,
}

/// The local PDF of a source, `None` if the source does not exist or its file is not on this
/// device (`ort: drive`, not synced). Only a plain `.pdf` name inside `quellen/dateien/`
/// counts: `datei` comes from a file that syncs, and the result is handed to the system to
/// open, so it must not name a path or a program.
pub fn quelle_datei(vault: &Vault, id: Id) -> Result<Option<PathBuf>> {
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    Ok(objekte::find(vault, id)?
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Quelle.as_str()))
        .and_then(|o| lokale_datei(vault, &o, &verdeckt)))
}

fn lokale_datei(vault: &Vault, o: &Objekt, verdeckt: &BTreeSet<String>) -> Option<PathBuf> {
    let name = o.doc.get_str("datei")?.trim();
    let einfach = !name.contains(['/', '\\', ':']);
    let pdf = name.to_lowercase().ends_with(".pdf");
    if !einfach || !pdf || steuerung::pdf_verdeckt(verdeckt, name) {
        return None;
    }
    let ordner = vault.path("quellen").join("dateien");
    let pfad = ordner.join(name);
    if !std::fs::symlink_metadata(&pfad).is_ok_and(|m| m.is_file()) {
        return None;
    }
    let basis = ordner.canonicalize().ok()?;
    let echt = pfad.canonicalize().ok()?;
    echt.starts_with(&basis).then_some(pfad)
}

/// What a node can lead to, beyond the brain itself.
struct Ziele<'a> {
    quellen: &'a BTreeMap<Id, QuelleKurz>,
    /// Lessons of exams kept back: nothing may lead there.
    verborgen: &'a BTreeSet<Id>,
    runde: &'a BTreeSet<Id>,
}

/// The nodes with a card in today's round; a pair card asks for both. An extra: without a round
/// a node just offers no repetition.
fn knoten_der_runde(vault: &Vault, jetzt: DateTime<FixedOffset>) -> BTreeSet<Id> {
    let Ok(runde) = karten::wiederholen_heute(vault, jetzt) else {
        return BTreeSet::new();
    };
    runde
        .karten
        .iter()
        .flat_map(|k| k.id.strip_prefix("v-").unwrap_or(&k.id).split('-'))
        .filter_map(|id| id.parse().ok())
        .collect()
}

/// Everything the view "Gehirn" shows, as of `jetzt`. Its day orders the subjects like the
/// overview does.
pub fn ansicht(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<GehirnAnsicht> {
    let g = Gehirn::laden(vault)?;
    let beherrschung = g.beherrschung_laden(vault)?;
    let lernstand = g.lernstand_laden(vault, jetzt)?;
    let faecher = uebersicht::faecher(vault, jetzt.date_naive())?.faecher;
    let (quellen, _) = objekte::list(vault, Typ::Quelle)?;
    let verdeckte_pdfs = steuerung::zurueckgehaltene_pdfs(vault)?;
    let quellen: BTreeMap<Id, QuelleKurz> = quellen
        .iter()
        .filter_map(|o| {
            let kurz = QuelleKurz {
                titel: Some(o.titel().to_string()).filter(|t| !t.is_empty()),
                datei: lokale_datei(vault, o, &verdeckte_pdfs).is_some(),
            };
            Some((o.id()?, kurz))
        })
        .collect();
    let notizen = notizen_der_knoten(vault)?;
    let verborgen = steuerung::zurueckgehaltene_lektionen(vault)?;
    let runde = knoten_der_runde(vault, jetzt);
    let eintraege = wb_eintraege(vault, jetzt)?;
    let ziele = Ziele {
        quellen: &quellen,
        verborgen: &verborgen,
        runde: &runde,
    };
    Ok(g.als_ansicht(
        &beherrschung,
        lernstand,
        faecher,
        &ziele,
        notizen,
        eintraege,
    ))
}

/// Reassigns the topic of a whiteboard plan by appending a `wb_thema` event via the whiteboard
/// protocol (`bretter::protokoll::schreibe`). `thema: None` moves the entry to "ohne Thema".
/// Existing log lines are never rewritten.
pub fn thema_aendern(
    vault: &Vault,
    plan: &str,
    thema: Option<Id>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let plan = plan.trim();
    if plan.is_empty() {
        return Err(Error::Rejected("Kein Eintrag gewählt.".into()));
    }
    let mut ev = serde_json::Map::new();
    ev.insert("art".into(), json!("wb_thema"));
    ev.insert("plan".into(), json!(plan));
    ev.insert(
        "thema".into(),
        match thema {
            Some(id) => json!(id.to_string()),
            None => Value::Null,
        },
    );
    protokoll::schreibe(vault, ev, jetzt)?;
    Ok(())
}

/// File ID -> short display name from the local Datei-Vaults, best-effort.
fn datei_namen(vault: &Vault) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let Ok(vaults) = dateien::vaults(vault) else {
        return out;
    };
    for dv in vaults {
        if dv.pfad.is_none() {
            continue;
        }
        let Ok(liste) = dateien::dateien(vault, dv.id) else {
            continue;
        };
        for d in liste {
            let kurz = d.pfad.rsplit('/').next().unwrap_or(&d.pfad).to_string();
            out.insert(d.kennung.to_string(), kurz);
        }
    }
    out
}

fn quelle_text(q: &Value, namen: &BTreeMap<String, String>) -> Option<String> {
    let obj = q.as_object()?;
    let datei_roh = obj
        .get("datei")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let datei = datei_roh.map(|d| {
        namen
            .get(d)
            .cloned()
            .unwrap_or_else(|| d.rsplit('/').next().unwrap_or(d).to_string())
    });
    let abschnitt = obj
        .get("abschnitt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let seite = obj
        .get("seite")
        .and_then(Value::as_u64)
        .map(|s| format!("S. {s}"));
    let ort = abschnitt.or(seite);
    match (datei, ort) {
        (Some(d), Some(o)) => Some(format!("{d} · {o}")),
        (Some(d), None) => Some(d),
        (None, Some(o)) => Some(o),
        (None, None) => None,
    }
}

/// Collects whiteboard plans with their resolved topics and sources ("womit gelernt").
fn wb_eintraege(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Vec<GehirnEintrag>> {
    let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?;
    let heute = jetzt.date_naive();
    let ctx = WbKontext::aus(&sitzungen.events);
    let namen = datei_namen(vault);
    let mut cortex_fach: BTreeMap<String, Option<String>> = BTreeMap::new();
    let mut eintraege: BTreeMap<String, (DateTime<FixedOffset>, GehirnEintrag)> = BTreeMap::new();

    for e in &sitzungen.events {
        if e.get("art").and_then(Value::as_str) != Some("wb_plan") {
            continue;
        }
        let Some(plan) = e.get("plan").and_then(Value::as_str) else {
            continue;
        };
        let Some(ts) = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        else {
            continue;
        };
        if ts.date_naive() > heute {
            continue;
        }
        let ablauf = e.get("ablauf").and_then(Value::as_str).unwrap_or("lektion");
        let blatt = e
            .get("blatt")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let erster_schritt = e
            .get("schritte")
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(|s| s.get("titel"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let titel = blatt
            .or(erster_schritt)
            .unwrap_or(match ablauf {
                "uebung" => "Übung",
                "lektion" => "Lektion",
                _ => "Whiteboard",
            })
            .to_string();
        let fach = match e.get("cortex").and_then(Value::as_str) {
            Some(c) => {
                if let Some(f) = cortex_fach.get(c) {
                    f.clone()
                } else {
                    let f = protokoll::fach_des_cortex(vault, c)?.map(|id| id.to_string());
                    cortex_fach.insert(c.to_string(), f.clone());
                    f
                }
            }
            None => None,
        };
        let mut quellen: Vec<String> = Vec::new();
        if let Some(b) = blatt {
            quellen.push(b.to_string());
        }
        if let Some(qs) = e.get("quellen").and_then(Value::as_array) {
            for q in qs {
                if let Some(t) = quelle_text(q, &namen) {
                    if !quellen.contains(&t) {
                        quellen.push(t);
                    }
                }
            }
        }
        eintraege.insert(
            plan.to_string(),
            (
                ts,
                GehirnEintrag {
                    plan: plan.to_string(),
                    titel,
                    datum: ts.date_naive().to_string(),
                    fach,
                    thema: ctx.plan_thema(plan),
                    quellen,
                },
            ),
        );
    }

    let mut liste: Vec<(DateTime<FixedOffset>, GehirnEintrag)> = eintraege.into_values().collect();
    liste.sort_by(|(ta, a), (tb, b)| tb.cmp(ta).then_with(|| b.plan.cmp(&a.plan)));
    Ok(liste.into_iter().map(|(_, e)| e).collect())
}

/// The notes per node. The text counts too: a link written outside the app (Obsidian, git) is
/// in the file long before the next save puts it into `knoten`.
fn notizen_der_knoten(vault: &Vault) -> Result<BTreeMap<Id, Vec<GehirnNotiz>>> {
    let mut out: BTreeMap<Id, Vec<GehirnNotiz>> = BTreeMap::new();
    for n in notizen::liste(vault)?.notizen {
        let mut knoten: BTreeSet<Id> = n.knoten.iter().copied().collect();
        knoten.extend(notizen::verweise(&n.text));
        for k in knoten {
            out.entry(k).or_default().push(GehirnNotiz {
                id: n.id,
                titel: n.titel.clone(),
            });
        }
    }
    Ok(out)
}

impl Gehirn {
    fn als_ansicht(
        &self,
        beherrschung: &BTreeMap<Id, Beherrschung>,
        mut lernstand: Lernstand,
        faecher: Vec<FachZeile>,
        ziele: &Ziele,
        mut notizen: BTreeMap<Id, Vec<GehirnNotiz>>,
        eintraege: Vec<GehirnEintrag>,
    ) -> GehirnAnsicht {
        let schluesse = self.schluesse();
        let aufgaben = self.aufgaben(ziele.verborgen);
        let fach_von: BTreeMap<&str, &str> = faecher
            .iter()
            .flat_map(|f| f.themen.iter().map(|t| (t.id.as_str(), f.id.as_str())))
            .collect();
        let knoten = self
            .knoten
            .values()
            .map(|k| {
                let (fach, thema) = ort(k, &faecher, &fach_von);
                GehirnKnoten {
                    id: k.id,
                    titel: k.titel.clone(),
                    art: k.art.clone(),
                    aussage: k.aussage.clone(),
                    aliase: k.aliase.clone(),
                    wissen: k.ist_wissen(),
                    fach,
                    thema,
                    tiefe: self.tiefe.get(&k.id).copied().unwrap_or(0),
                    beherrschung: beherrschung.get(&k.id).copied().unwrap_or_default(),
                    stand: lernstand.knoten.remove(&k.id).unwrap_or_default(),
                    folgt_aus: k.folgt_aus.clone(),
                    verwechselbar: self.verwechselbar(k.id),
                    voraussetzungen: self
                        .voraussetzungen(k.id)
                        .map(|b| zeilen(&b))
                        .unwrap_or_default(),
                    haengt_an: self.haengt_an_in(&schluesse, k.id),
                    verweise: self.verweise(k, ziele),
                    notizen: notizen.remove(&k.id).unwrap_or_default(),
                    wiederholen: ziele.runde.contains(&k.id),
                    aufgabe: aufgaben.get(&k.id).cloned(),
                }
            })
            .collect();
        let faecher = faecher
            .into_iter()
            .map(|f| GehirnFach {
                id: f.id,
                titel: f.titel,
                kurz: f.kurz,
                gebiet: f.gebiet,
                themen: f
                    .themen
                    .into_iter()
                    .map(|t| GehirnThema {
                        id: t.id,
                        titel: t.titel,
                        nr: t.nr,
                        kapitel: t.kapitel,
                        kapitel_titel: t.kapitel_titel,
                    })
                    .collect(),
            })
            .collect();
        GehirnAnsicht {
            faecher,
            knoten,
            zirkel: self.zyklen.clone(),
            kanten: lernstand.kanten,
            ketten: lernstand.ketten,
            themen: lernstand.themen.into_values().collect(),
            eintraege,
        }
    }

    /// Per node the first task that names it.
    fn aufgaben(&self, verborgen: &BTreeSet<Id>) -> BTreeMap<Id, GehirnAufgabe> {
        let mut out = BTreeMap::new();
        for l in self.lektionen.values() {
            if l.rolle.is_none() || verborgen.contains(&l.id) {
                continue;
            }
            for k in l.alle_knoten() {
                out.entry(k).or_insert_with(|| GehirnAufgabe {
                    lektion: l.id,
                    titel: l.titel.clone(),
                    thema: l.thema,
                });
            }
        }
        out
    }

    /// Steps that teach the node first, then what `quellen` names, each place once.
    fn verweise(&self, k: &Knoten, ziele: &Ziele) -> Vec<GehirnVerweis> {
        let mut gesehen: BTreeSet<(Id, Option<String>)> = BTreeSet::new();
        let mut schritt = |lektion: Id, name: &str, out: &mut Vec<GehirnVerweis>| {
            let Some(l) = self.lektionen.get(&lektion) else {
                return false;
            };
            // A source can name a step that was renamed since: the lesson is still right.
            let verweis = match l.schritte.get(name) {
                Some(titel) => GehirnVerweis::Schritt {
                    lektion,
                    lektion_titel: l.titel.clone(),
                    thema: l.thema,
                    schritt: name.to_string(),
                    schritt_titel: titel.clone(),
                },
                None => GehirnVerweis::Lektion {
                    lektion,
                    lektion_titel: l.titel.clone(),
                    thema: l.thema,
                },
            };
            let bekannt = l.schritte.contains_key(name).then(|| name.to_string());
            if gesehen.insert((lektion, bekannt)) {
                out.push(verweis);
            }
            true
        };
        let mut out = Vec::new();
        for (lektion, name) in self.gelehrt_in(k.id) {
            schritt(lektion, &name, &mut out);
        }
        for q in &k.quellen {
            match q {
                Quelle::Schritt {
                    lektion,
                    schritt: s,
                } if schritt(*lektion, s, &mut out) => {}
                Quelle::Seite { quelle, seite } => {
                    let kurz = ziele.quellen.get(quelle);
                    out.push(GehirnVerweis::Seite {
                        quelle: *quelle,
                        titel: kurz.and_then(|q| q.titel.clone()),
                        seite: *seite,
                        datei: kurz.is_some_and(|q| q.datei),
                    });
                }
                andere => out.push(GehirnVerweis::Herkunft {
                    text: andere.to_string(),
                }),
            }
        }
        for l in self.lektionen.values() {
            let genannt = out.iter().any(|v| {
                matches!(v, GehirnVerweis::Schritt { lektion, .. }
                    | GehirnVerweis::Lektion { lektion, .. } if *lektion == l.id)
            });
            if !genannt && l.knoten.contains(&k.id) {
                out.push(GehirnVerweis::Lektion {
                    lektion: l.id,
                    lektion_titel: l.titel.clone(),
                    thema: l.thema,
                });
            }
        }
        out.retain(|v| match v {
            GehirnVerweis::Schritt { lektion, .. } | GehirnVerweis::Lektion { lektion, .. } => {
                !ziele.verborgen.contains(lektion)
            }
            _ => true,
        });
        out
    }
}

/// Subject and topic of a node. A topic of another subject is not the node's place.
pub(super) fn ort(
    k: &Knoten,
    faecher: &[FachZeile],
    fach_von: &BTreeMap<&str, &str>,
) -> (Option<String>, Option<String>) {
    let fach = k
        .fach
        .map(|f| f.to_string())
        .filter(|f| faecher.iter().any(|z| z.id == *f));
    let thema = k.themen.iter().map(Id::to_string).find(|t| {
        fach_von
            .get(t.as_str())
            .is_some_and(|f| fach.as_deref().is_none_or(|e| e == *f))
    });
    let fach = fach.or_else(|| {
        let t = thema.as_deref()?;
        fach_von.get(t).map(|f| f.to_string())
    });
    (fach, thema)
}

/// The tree without its root. Children come after their parent in [`Baum::knoten`], so one
/// pass assigns every level.
fn zeilen(baum: &Baum) -> Vec<GehirnVoraussetzung> {
    let mut lage = vec![(0u32, 0u32); baum.knoten.len()];
    for (i, k) in baum.knoten.iter().enumerate() {
        let ebene = lage[i].0 + 1;
        for (j, kinder) in k.begruendungen.iter().enumerate() {
            for c in kinder {
                lage[*c] = (ebene, u32::try_from(j).unwrap_or(u32::MAX));
            }
        }
    }
    baum.knoten
        .iter()
        .zip(lage)
        .skip(1)
        .map(|(k, (ebene, begruendung))| GehirnVoraussetzung {
            knoten: k.knoten,
            ebene,
            begruendung,
            schon_genannt: k.abgeschnitten,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lernen::Lernsitzung;
    use std::fs;
    use std::time::Duration;
    use tempfile::TempDir;

    const FACH: &str = "01M61H2D000000000000000F01";
    const THEMA: &str = "01M61H2D000000000000000T01";
    const THEMA2: &str = "01M61H2D000000000000000T02";
    const LEKTION: &str = "01M61H2D000000000000000A01";
    const QUELLE: &str = "01M61H2D000000000000000Q01";

    fn id(n: u8) -> String {
        format!("01M61H2D000000000000000K0{n}")
    }

    fn heute() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-10-30T12:00:00+01:00").unwrap()
    }

    fn vault() -> (TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        (dir, v)
    }

    fn schreibe(v: &Vault, pfad: &str, text: &str) {
        let p = v.path(pfad);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn knoten(v: &Vault, n: u8, zusatz: &str) {
        let k = id(n);
        schreibe(
            v,
            &format!("knoten/{k}-k.md"),
            &format!("---\nid: {k}\ntyp: knoten\nschema: 1\ntitel: K{n}\n{zusatz}\n---\n"),
        );
    }

    /// A subject with two topics and a lesson: `s-eins` teaches node 1, `s-zwei` node 2,
    /// `s-frei` teaches nothing.
    fn fach(v: &Vault) {
        schreibe(
            v,
            &format!("faecher/{FACH}-e/fach.md"),
            &format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Fach\nkurz: F\n---\n"),
        );
        for (t, nr) in [(THEMA, 1), (THEMA2, 2)] {
            schreibe(
                v,
                &format!("faecher/{FACH}-e/themen/{t}-t.md"),
                &format!(
                    "---\nid: {t}\ntyp: thema\nschema: 1\ntitel: T{nr}\nfach: {FACH}\nkapitel: 1\nnr: {nr}\n---\n"
                ),
            );
        }
        let (k1, k2) = (id(1), id(2));
        schreibe(
            v,
            &format!("faecher/{FACH}-e/lektionen/{LEKTION}-l.md"),
            &format!(
                "---\nid: {LEKTION}\ntyp: lektion\nschema: 1\ntitel: L\nfach: {FACH}\nthema: {THEMA}\nknoten: [{k1}, {k2}]\n---\n\
                 ## Erst {{#s-eins verdeckt_ab=A lehrt={k1}}}\nText\n\n\
                 ## Dann {{#s-zwei verdeckt_ab=A lehrt={k2}}}\nText\n\n\
                 ## Frei {{#s-frei verdeckt_ab=A}}\nText\n\n\
                 :::kernaussage\nSatz\n:::\n"
            ),
        );
    }

    fn zeile(a: &GehirnAnsicht, n: u8) -> &GehirnKnoten {
        a.knoten.iter().find(|k| k.id.to_string() == id(n)).unwrap()
    }

    #[test]
    fn empty_vault_has_no_nodes() {
        let (_d, v) = vault();
        let a = ansicht(&v, heute()).unwrap();
        assert!(a.knoten.is_empty());
        assert!(a.faecher.is_empty());
        assert!(a.zirkel.is_empty());
    }

    #[test]
    fn nodes_come_with_place_depth_and_both_queries() {
        let (_d, v) = vault();
        fach(&v);
        knoten(&v, 1, &format!("fach: {FACH}\nthemen: [{THEMA}]"));
        let (k1, k3) = (id(1), id(3));
        knoten(
            &v,
            2,
            &format!(
                "art: formel\naussage: A\nthemen: [{THEMA2}]\nfolgt_aus: [[{k1}, {k3}], [{k3}]]"
            ),
        );
        knoten(
            &v,
            3,
            &format!("folgt_aus: [[{k1}]]\nverwechselbar_mit: [{k1}]"),
        );

        let a = ansicht(&v, heute()).unwrap();
        assert_eq!(a.knoten.len(), 3);
        assert_eq!(a.faecher[0].kurz.as_deref(), Some("F"));
        assert_eq!(a.faecher[0].themen.len(), 2);

        let z2 = zeile(&a, 2);
        assert_eq!(z2.tiefe, 2);
        assert_eq!(z2.art.as_deref(), Some("formel"));
        // No `fach` of its own: it takes the subject of its topic.
        assert_eq!(z2.fach.as_deref(), Some(FACH));
        assert_eq!(z2.thema.as_deref(), Some(THEMA2));
        assert_eq!(z2.beherrschung, Beherrschung::Neu);
        // Without any subject or topic it has no place.
        assert_eq!(zeile(&a, 3).fach, None);
        assert_eq!(zeile(&a, 3).thema, None);

        assert_eq!(zeile(&a, 1).haengt_an.len(), 2);
        assert_eq!(zeile(&a, 1).haengt_an[0].to_string(), id(3));
        assert!(z2.haengt_an.is_empty());
        assert_eq!(zeile(&a, 1).verwechselbar[0].to_string(), id(3));

        // [1, 3] or [3]: 3 is expanded once, the second time it only counts as named.
        let zeilen: Vec<(String, u32, u32, bool)> = z2
            .voraussetzungen
            .iter()
            .map(|z| {
                (
                    z.knoten.to_string(),
                    z.ebene,
                    z.begruendung,
                    z.schon_genannt,
                )
            })
            .collect();
        assert_eq!(
            zeilen,
            vec![
                (id(1), 1, 0, false),
                (id(3), 1, 0, false),
                (id(1), 2, 0, true),
                (id(3), 1, 1, true),
            ]
        );
    }

    #[test]
    fn places_are_steps_then_lessons_then_sources() {
        let (_d, v) = vault();
        fach(&v);
        schreibe(
            &v,
            &format!("quellen/{QUELLE}-q.md"),
            &format!("---\nid: {QUELLE}\ntyp: quelle\nschema: 1\ntitel: Skript\ndatei: skript.pdf\n---\n"),
        );
        let fremd = "01M61H2D000000000000000A02";
        knoten(
            &v,
            1,
            &format!(
                "quellen:\n- lektion:{LEKTION}#s-eins\n- lektion:{LEKTION}#s-frei\n- lektion:{LEKTION}#s-alt\n- lektion:{fremd}#s-x\n- quelle:{QUELLE}#S12\n- learnharness:abc"
            ),
        );

        let a = ansicht(&v, heute()).unwrap();
        let lektion = LEKTION.parse().unwrap();
        let verweise = &zeile(&a, 1).verweise;
        assert_eq!(
            verweise[0],
            GehirnVerweis::Schritt {
                lektion,
                lektion_titel: "L".into(),
                thema: Some(THEMA.parse().unwrap()),
                schritt: "s-eins".into(),
                schritt_titel: "Erst".into(),
            }
        );
        assert!(
            matches!(&verweise[1], GehirnVerweis::Schritt { schritt, .. } if schritt == "s-frei")
        );
        // A step that no longer exists still leads to its lesson.
        assert!(matches!(verweise[2], GehirnVerweis::Lektion { .. }));
        assert_eq!(
            verweise[3],
            GehirnVerweis::Herkunft {
                text: format!("lektion:{fremd}#s-x")
            }
        );
        assert_eq!(
            verweise[4],
            GehirnVerweis::Seite {
                quelle: QUELLE.parse().unwrap(),
                titel: Some("Skript".into()),
                seite: 12,
                datei: false,
            }
        );
        assert_eq!(
            verweise[5],
            GehirnVerweis::Herkunft {
                text: "learnharness:abc".into()
            }
        );
        assert_eq!(verweise.len(), 6);
    }

    #[test]
    fn notes_that_name_a_node_come_with_it() {
        let (_d, v) = vault();
        knoten(&v, 1, "");
        knoten(&v, 2, "");
        let (k1, k2) = (id(1), id(2));
        schreibe(
            &v,
            "notizen/01M61H2D000000000000000N01-a.md",
            &format!(
                "---\nid: 01M61H2D000000000000000N01\ntyp: notiz\nschema: 1\ntitel: Eine\nknoten: [{k1}]\n---\nSiehe [[{k1}|K1]].\n"
            ),
        );
        // Only a link, written outside the app; a link in code counts for nobody.
        schreibe(
            &v,
            "notizen/01M61H2D000000000000000N02-b.md",
            &format!(
                "---\nid: 01M61H2D000000000000000N02\ntyp: notiz\nschema: 1\ntitel: Zwei\n---\n[[{k1}]]\n\n`[[{k2}]]`\n"
            ),
        );
        let a = ansicht(&v, heute()).unwrap();
        let titel: Vec<&str> = zeile(&a, 1)
            .notizen
            .iter()
            .map(|n| n.titel.as_str())
            .collect();
        assert_eq!(titel, ["Eine", "Zwei"]);
        assert!(zeile(&a, 2).notizen.is_empty());
    }

    #[test]
    fn a_lesson_that_only_names_the_node_is_a_place() {
        let (_d, v) = vault();
        fach(&v);
        let k = id(3);
        let pfad = format!("faecher/{FACH}-e/lektionen/{LEKTION}-l.md");
        let text = fs::read_to_string(v.path(&pfad)).unwrap();
        schreibe(
            &v,
            &pfad,
            &text.replacen("knoten: [", &format!("knoten: [{k}, "), 1),
        );
        knoten(&v, 3, "art: begriff");
        let a = ansicht(&v, heute()).unwrap();
        assert!(matches!(
            zeile(&a, 3).verweise.as_slice(),
            [GehirnVerweis::Lektion { .. }]
        ));
    }

    /// An exam whose only part names `lektion`.
    fn pruefung(v: &Vault, lektion: &str, unberuehrt: bool) {
        let p = "01M61H2D000000000000000P01";
        schreibe(
            v,
            &format!("faecher/{FACH}-e/pruefungen/{p}-p.md"),
            &format!(
                "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: P\nfach: {FACH}\nart: pruefung\n\
                 dauer_min: 60\nunberuehrt: {unberuehrt}\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  \
                 lektionen:\n  - {lektion}\n---\n"
            ),
        );
    }

    /// A task of the subject that names node 1, on top of [`fach`].
    fn aufgabe(v: &Vault) {
        let (a, k) = ("01M61H2D000000000000000A03", id(1));
        schreibe(
            v,
            &format!("faecher/{FACH}-e/lektionen/{a}-a.md"),
            &format!(
                "---\nid: {a}\ntyp: lektion\nschema: 1\ntitel: Rechnen\nfach: {FACH}\nthema: {THEMA}\n\
                 rolle: altaufgabe\nknoten: [{k}]\n---\n## Los {{#s-los verdeckt_ab=A lehrt={k}}}\nText\n"
            ),
        );
    }

    fn lehrt_in(k: &GehirnKnoten, lektion: &str) -> bool {
        k.verweise.iter().any(|w| match w {
            GehirnVerweis::Schritt { lektion: l, .. }
            | GehirnVerweis::Lektion { lektion: l, .. } => l.to_string() == lektion,
            _ => false,
        })
    }

    #[test]
    fn a_task_is_a_target_until_its_exam_is_kept_back() {
        let (_d, v) = vault();
        fach(&v);
        knoten(&v, 1, "art: begriff");
        aufgabe(&v);
        let a = "01M61H2D000000000000000A03";

        pruefung(&v, a, false);
        let z = ansicht(&v, heute()).unwrap();
        let k = zeile(&z, 1);
        assert_eq!(
            k.aufgabe.as_ref().map(|t| t.titel.as_str()),
            Some("Rechnen")
        );
        assert!(lehrt_in(k, a));

        pruefung(&v, a, true);
        let z = ansicht(&v, heute()).unwrap();
        let k = zeile(&z, 1);
        assert_eq!(k.aufgabe, None);
        // The lesson of the exam is gone from the places too, the path of the topic stays.
        assert!(!lehrt_in(k, a));
        assert!(lehrt_in(k, LEKTION));
    }

    #[test]
    fn a_node_offers_repetition_at_any_stage_of_its_topic() {
        let (_d, v) = vault();
        fach(&v);
        knoten(
            &v,
            1,
            &format!("art: formel\naussage: A\nfach: {FACH}\nthemen: [{THEMA}]"),
        );
        // Decided 24. 11.: cards come at every stage, no method of the topic has one here.
        assert!(zeile(&ansicht(&v, heute()).unwrap(), 1).wiederholen);
    }

    #[test]
    fn local_pdf_of_a_source_is_found_and_only_a_pdf() {
        let (_d, v) = vault();
        let quelle = |datei: &str| {
            schreibe(
                &v,
                &format!("quellen/{QUELLE}-q.md"),
                &format!(
                    "---\nid: {QUELLE}\ntyp: quelle\nschema: 1\ntitel: S\ndatei: {datei}\n---\n"
                ),
            );
        };
        let q: Id = QUELLE.parse().unwrap();
        quelle("skript.pdf");
        assert_eq!(quelle_datei(&v, q).unwrap(), None);
        schreibe(&v, "quellen/dateien/skript.pdf", "x");
        assert!(quelle_datei(&v, q).unwrap().is_some());

        schreibe(&v, "quellen/dateien/tool.exe", "x");
        schreibe(&v, "aussen.pdf", "x");
        for boese in ["tool.exe", "../../aussen.pdf", "..\\..\\aussen.pdf"] {
            quelle(boese);
            assert_eq!(quelle_datei(&v, q).unwrap(), None, "{boese}");
        }
    }

    #[test]
    fn a_jump_leaves_the_steps_before_it_as_they_were() {
        let (_d, v) = vault();
        fach(&v);
        knoten(&v, 1, "art: begriff");
        knoten(&v, 2, "art: begriff");

        let (l, stand) =
            Lernsitzung::starte_sprung(&v, LEKTION.parse().unwrap(), "s-zwei", Duration::ZERO)
                .unwrap();
        assert_eq!(stand.ansicht.phase, crate::ablauf::Phase::Schritt);
        drop(l);

        let a = ansicht(&v, heute()).unwrap();
        assert_eq!(zeile(&a, 1).beherrschung, Beherrschung::Neu);
        assert_eq!(zeile(&a, 2).beherrschung, Beherrschung::Gesehen);
    }

    #[test]
    fn thema_aendern_accepts_any_topic_when_the_cortex_matches_no_subject() {
        let (_d, v) = vault();
        fach(&v);
        let plan = "01M61H2D000000000000000P01";
        crate::log::append(
            &v.path("sitzungen"),
            "pc",
            serde_json::json!({
                "art": "wb_plan",
                "brett": "01M61H2D000000000000000B01",
                "plan": plan,
                "cortex": "Alter Name",
                "ablauf": "uebung",
                "schritte": [{"titel": "Aufgabe 1"}],
                "t": "2026-10-30T10:00:00+01:00"
            })
            .as_object()
            .unwrap()
            .clone(),
        )
        .unwrap();

        thema_aendern(&v, plan, Some(THEMA.parse().unwrap()), heute()).unwrap();
        let a = ansicht(&v, heute()).unwrap();
        assert_eq!(a.eintraege[0].thema, Some(THEMA.parse().unwrap()));
        assert!(thema_aendern(
            &v,
            plan,
            Some("01M61H2D000000000000000T99".parse().unwrap()),
            heute()
        )
        .is_err());
    }

    #[test]
    fn thema_aendern_writes_log_and_moves_wb_entry_and_sources() {
        let (_d, v) = vault();
        fach(&v);
        let fach2 = "01M61H2D000000000000000F02";
        let fremdes_thema = "01M61H2D000000000000000T98";
        schreibe(
            &v,
            &format!("faecher/{fach2}-analysis/fach.md"),
            &format!("---\nid: {fach2}\ntyp: fach\nschema: 1\ntitel: Analysis\n---\n"),
        );
        schreibe(
            &v,
            &format!("faecher/{fach2}-analysis/themen/{fremdes_thema}-t.md"),
            &format!(
                "---\nid: {fremdes_thema}\ntyp: thema\nschema: 1\ntitel: Integrale\nfach: {fach2}\n---\n"
            ),
        );
        let plan = "01M61H2D000000000000000P01";
        let brett = "01M61H2D000000000000000B01";
        let append = |val: serde_json::Value| {
            crate::log::append(&v.path("sitzungen"), "pc", val.as_object().unwrap().clone())
                .unwrap();
        };
        append(serde_json::json!({
            "art": "wb_plan",
            "brett": brett,
            "plan": plan,
            "cortex": "Fach",
            "ablauf": "uebung",
            "blatt": "Blatt 5.pdf",
            "quellen": [{"datei": "Skriptum.pdf", "abschnitt": "S. 38–46"}],
            "thema": THEMA,
            "schritte": [{"titel": "Aufgabe 2"}],
            "t": "2026-10-30T10:00:00+01:00"
        }));
        append(serde_json::json!({
            "art": "wb_ansatz",
            "brett": brett,
            "plan": plan,
            "schritt": 0,
            "urteil": "allein",
            "hilfe": 0,
            "thema": THEMA,
            "t": "2026-10-30T10:01:00+01:00"
        }));

        let vor = ansicht(&v, heute()).unwrap();
        assert_eq!(vor.eintraege.len(), 1);
        assert_eq!(vor.eintraege[0].thema, Some(THEMA.parse().unwrap()));
        assert_eq!(vor.eintraege[0].fach.as_deref(), Some(FACH));
        assert!(vor.eintraege[0]
            .quellen
            .iter()
            .any(|q| q.contains("Blatt 5")));
        assert!(vor.eintraege[0]
            .quellen
            .iter()
            .any(|q| q.contains("Skriptum") && q.contains("S. 38")));

        // Reassigning with one call appends `wb_thema` via `protokoll::schreibe`.
        let t2: Id = THEMA2.parse().unwrap();
        thema_aendern(&v, plan, Some(t2), heute()).unwrap();
        let nach = ansicht(&v, heute()).unwrap();
        assert_eq!(nach.eintraege[0].thema, Some(t2));
        let stand2 = nach.themen.iter().find(|t| t.thema == t2).unwrap();
        assert_eq!(stand2.anfang.allein, 1);

        // Topic from a different Cortex/Fach is rejected by `pruefe_thema`.
        assert!(thema_aendern(&v, plan, Some(fremdes_thema.parse().unwrap()), heute()).is_err());

        // Unknown plan or unknown topic is rejected.
        assert!(thema_aendern(&v, "01M61H2D000000000000000P99", Some(t2), heute()).is_err());
        assert!(thema_aendern(
            &v,
            plan,
            Some("01M61H2D000000000000000T99".parse().unwrap()),
            heute(),
        )
        .is_err());

        // Without a device name, `protokoll::schreibe` refuses with `Error::NoDevice`.
        let dir2 = tempfile::tempdir().unwrap();
        let v_ohne = Vault::init(dir2.path()).unwrap();
        assert!(matches!(
            thema_aendern(&v_ohne, plan, None, heute()),
            Err(Error::NoDevice)
        ));
    }

    #[test]
    fn quelle_datei_hides_withheld_exam_pdfs() {
        let (_dir, v) = vault();
        let q = Id::new();
        let pdf_dir = v.path("quellen").join("dateien");
        fs::create_dir_all(&pdf_dir).unwrap();
        fs::write(pdf_dir.join("Klausur_2025.pdf"), b"%PDF-1.4").unwrap();
        schreibe(
            &v,
            &format!("quellen/{q}-q.md"),
            &format!("---\nid: {q}\ntyp: quelle\nschema: 1\ntitel: Klausur\ndatei: Klausur_2025.pdf\n---\n"),
        );
        assert!(quelle_datei(&v, q).unwrap().is_some());

        let pruefung = Id::new();
        schreibe(
            &v,
            "faecher/test/fach.md",
            &format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Test\n---\n"),
        );
        schreibe(
            &v,
            &format!("faecher/test/pruefungen/{pruefung}-p.md"),
            &format!(
                "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur 2025\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: Klausur_2025.pdf\nteilaufgaben:\n  - nr: \"1\"\n    punkte: 10\n---\n"
            ),
        );
        assert_eq!(quelle_datei(&v, q).unwrap(), None);
    }
}
