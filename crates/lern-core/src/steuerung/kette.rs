//! The chain for what counts at the exam (0.8.5, K4): formulas, "Wie fängst du an?" to an old
//! task, a changed variant. The code decides what comes and in which order, the tutor only asks
//! (code before AI). Everything is computed from the logs on every read, nothing is stored. See
//! `docs/format/steuerung.md`, "Karten-Kette".

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;
use serde_json::{json, Value};

use super::{Bild, Umfang};
use crate::ablauf::Note;
use crate::error::{Error, Result};
use crate::fsrs::{self, AGAIN, GOOD, HARD};
use crate::gehirn::lernstand::{Gelesen, Versuch};
use crate::gehirn::wissen::KantenArt;
use crate::gehirn::Gehirn;
use crate::karten::{self, Aenderung, Karte, KartenArt, Variante};
use crate::log::Event;
use crate::stufen::Wichtigkeit;
use crate::{angaben, objekte, Id, Vault};

/// Formulas in one round: enough to be mixed in, few enough that the round stays a chain.
const MAX_FORMELN: usize = 3;
/// Number of confusable topics mixed in one interleaved round (#2124).
const MIN_GEMISCHTE_THEMEN: usize = 2;
const MAX_GEMISCHTE_THEMEN: usize = 4;
/// Guiding question shown before every step in exam-mix mode (#2124).
pub const METHODENFRAGE: &str = "Welche Methode und warum?";
/// `niveau` of a variant: 1 easier than its task, 2 like it, 3 harder (`docs/format/karten.md`).
const NIVEAU_LEICHT: u8 = 1;
const NIVEAU_START: u8 = 2;
const NIVEAU_SCHWER: u8 = 3;

/// A task done before: a lesson with `rolle`, or a part of a sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AlteAufgabe.ts"))]
pub struct AlteAufgabe {
    /// The lesson ID, or `<sheet id>#<nr>`: the same as `bezug` of a variant.
    pub aufgabe: String,
    /// The task's own title, never the topic's: mixed practice names no chapter.
    pub titel: String,
    pub thema: Id,
    /// The subject of the sheet for a part of a sheet (`<sheet id>#<nr>`); `None` for a lesson.
    pub fach: Option<String>,
    /// "muss ich wirklich können": work it through. Otherwise only the start.
    pub ganz: bool,
    /// The task as Markdown with its givens and part, from the lesson; a part of a sheet without
    /// a lesson has none (its text is only in the PDF). Filled by [`kette`] for the step it asks.
    pub text: Option<String>,
}

/// A variant as the chain shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KettenVariante.ts"))]
pub struct KettenVariante {
    pub id: String,
    pub bezug: String,
    /// `getauscht`, `grenzfall` or `dazu`.
    pub aenderung: String,
    pub niveau: u8,
    pub frage: String,
    pub ansatz: String,
    pub loesung: Option<String>,
    /// The topic of this variant, kept internally for mixed rounds.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub thema: Option<Id>,
}

/// One step of a round.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KettenSchritt.ts"))]
pub enum KettenSchritt {
    Formel {
        karte: Karte,
    },
    /// "Wie fängst du an?"
    Ansatz {
        aufgabe: AlteAufgabe,
    },
    Variante {
        variante: KettenVariante,
        /// Easier than the variant that was hard last time: the wave goes down first.
        leichter: bool,
    },
}

impl KettenSchritt {
    /// The real topic of this step, used for judging and FSRS even when hidden from the learner.
    pub fn thema(&self) -> Option<Id> {
        match self {
            Self::Formel { karte } => karte.thema.as_deref().and_then(|t| t.parse().ok()),
            Self::Ansatz { aufgabe } => Some(aufgabe.thema),
            Self::Variante { variante, .. } => variante.thema,
        }
    }

    fn id(&self) -> &str {
        match self {
            Self::Formel { karte } => &karte.id,
            Self::Ansatz { aufgabe } => &aufgabe.aufgabe,
            Self::Variante { variante, .. } => &variante.id,
        }
    }
}

/// One of the three signs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KettenGlied.ts"))]
pub enum KettenGlied {
    /// Something of it is due.
    Offen,
    /// There is some and none of it is due.
    Geschafft,
    /// Nothing of it: no card, task or variant, or a formula sheet is allowed.
    Entfaellt,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenKettenStand.ts"))]
pub struct KartenKettenStand {
    pub formel: KettenGlied,
    pub ansatz: KettenGlied,
    pub variante: KettenGlied,
}

/// A round of the chain on one topic, or mixed across 2–4 confusable topics (#2124).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenKette.ts"))]
pub struct KartenKette {
    pub thema: Id,
    pub titel: String,
    /// In this order. Empty when nothing is due.
    pub schritte: Vec<KettenSchritt>,
    pub stand: KartenKettenStand,
    /// Interleaved round across confusable topics: chapter names stay hidden.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub gemischt: bool,
    /// The 2–4 topics mixed in this round; empty for a single-topic chain.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<Id>>", optional))]
    pub themen: Vec<Id>,
    /// Exam mix: the card shows no chapter or topic hint.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub verberge_kapitelhinweis: bool,
    /// Exam mix: ask „Welche Methode und warum?“ before the step itself.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub methodenfrage_vorweg: bool,
    /// Exam mix: the guiding question delivered with a non-empty mixed round.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub leitfrage: Option<String>,
}

fn glied(da: bool, offen: bool) -> KettenGlied {
    match (da, offen) {
        (false, _) => KettenGlied::Entfaellt,
        (true, true) => KettenGlied::Offen,
        (true, false) => KettenGlied::Geschafft,
    }
}

/// The target level of the next variant from the levels and grades of the topic's variants,
/// oldest first (#586), and the level that was hard if the wave is on its way down. Hard means
/// Hard or Again: it needed help. After that comes one level below; once that went well, one
/// above the hard one, so it goes beyond the old level.
fn welle(verlauf: &[(u8, u8)]) -> (u8, Option<u8>) {
    let mut ziel = NIVEAU_START;
    let mut gipfel = None;
    for &(niveau, note) in verlauf {
        if note <= HARD {
            gipfel = Some(niveau);
            ziel = niveau.saturating_sub(1).max(NIVEAU_LEICHT);
        } else {
            ziel = (niveau.max(gipfel.unwrap_or(0)) + 1).min(NIVEAU_SCHWER);
            gipfel = None;
        }
    }
    (ziel, gipfel)
}

/// "Formelblatt erlaubt" is `formelsammlung.modus` `gestellt` or `eigene` at the subject.
fn formelblatt(vault: &Vault, fach: &str) -> Result<bool> {
    let Ok(id) = fach.parse::<Id>() else {
        return Ok(false);
    };
    Ok(objekte::find(vault, id)?
        .and_then(|o| angaben::lies(&o.doc))
        .and_then(|a| a.hilfsmittel)
        .and_then(|h| h.modus)
        .is_some_and(|m| matches!(m.as_str(), "gestellt" | "eigene")))
}

fn faellig(stand: Option<&karten::KartenStand>, ziel: f64, heute: NaiveDate) -> bool {
    stand.is_none_or(|s| s.faellig_am(ziel) <= heute)
}

fn aenderung_text(a: Aenderung) -> &'static str {
    match a {
        Aenderung::Getauscht => "getauscht",
        Aenderung::Grenzfall => "grenzfall",
        Aenderung::Dazu => "dazu",
    }
}

fn kurz(v: &Variante) -> KettenVariante {
    KettenVariante {
        id: v.id.clone(),
        bezug: v.bezug.clone(),
        aenderung: aenderung_text(v.aenderung).to_string(),
        niveau: v.niveau,
        frage: v.frage.clone(),
        ansatz: v.ansatz.clone(),
        loesung: v.loesung.clone(),
        thema: v.thema.as_deref().and_then(|t| t.trim().parse().ok()),
    }
}

/// `(karte, note)` of a review line.
fn review(e: &Event) -> Option<(&str, u8)> {
    if e.get("art").and_then(Value::as_str) != Some("review") {
        return None;
    }
    let note = e
        .get("note")
        .and_then(Value::as_u64)
        .filter(|n| (1..=4).contains(n))?;
    Some((e.get("karte").and_then(Value::as_str)?, note as u8))
}

impl Bild {
    fn schwach(&self, thema: Id) -> bool {
        self.befunde().iter().any(|b| b.thema == thema)
    }

    /// Target retention of a topic, as for its cards and tasks.
    fn behaltensrate(&self, thema: Id, schwach: bool) -> f64 {
        let info = &self.themen[&thema];
        karten::ziel_behaltensrate(
            self.wichtigkeiten.rate([info.roh.as_str()]),
            info.tage_bis,
            schwach,
        )
    }

    /// Old tasks of a topic with whether they may come again, the longest unseen first. A task
    /// that waits stays out: the same task only comes back after a long time.
    fn alte_aufgaben(&self, thema: Id, schwach: bool) -> Vec<(AlteAufgabe, bool)> {
        let ganz = self.wichtigkeiten.von(&self.themen[&thema].roh) == Wichtigkeit::Muss;
        let mut out: Vec<(NaiveDate, AlteAufgabe, bool)> = Vec::new();
        let mut dazu =
            |aufgabe: String, fach: Option<String>, titel: &str, versuche: &[Versuch]| {
                let mut versuche = versuche.to_vec();
                versuche.extend(self.ansaetze.get(&aufgabe).into_iter().flatten());
                let Some(letzte) = versuche.iter().map(|v| v.tag).max() else {
                    return;
                };
                let dran = self.aufgabe_dran(&versuche, Some(thema), schwach);
                let a = AlteAufgabe {
                    aufgabe,
                    titel: titel.to_string(),
                    thema,
                    fach,
                    ganz,
                    text: None,
                };
                out.push((letzte, a, dran));
            };
        for l in &self.lektionen {
            let Ok(id) = l.id.parse::<Id>() else {
                continue;
            };
            if l.rolle.is_none()
                || self.thema_der_lektion(l) != Some(thema)
                || self.zurueckgehalten.contains(&id)
            {
                continue;
            }
            let versuche = self.versuche.get(&id).map_or(&[][..], Vec::as_slice);
            dazu(l.id.clone(), None, &l.titel, versuche);
        }
        for ((blatt, nr), t) in &self.teile {
            if t.themen.contains(&thema) {
                dazu(
                    format!("{blatt}#{nr}"),
                    t.fach.clone(),
                    &t.titel,
                    &t.versuche,
                );
            }
        }
        out.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.titel.cmp(&b.1.titel)));
        out.into_iter().map(|(_, a, d)| (a, d)).collect()
    }

    /// Whether a card belongs to the topic: a node by its `themen`, a file by its `thema`.
    fn karte_im_thema(&self, karte: &str, thema: Id) -> bool {
        let Ok(id) = karte.parse::<Id>() else {
            return false;
        };
        match self.gehirn.knoten.get(&id) {
            Some(k) => k.themen.contains(&thema),
            None => self.karten_thema.get(&id) == Some(&Some(thema)),
        }
    }

    /// Whether a topic has already been practiced at least once (blocked learning before mixing).
    fn thema_gelernt(
        &self,
        thema: Id,
        alle_karten: &[Karte],
        alle_varianten: &[Variante],
        stand: &BTreeMap<String, karten::KartenStand>,
    ) -> bool {
        if self.bilder.get(&thema).is_some_and(|b| !b.tage.is_empty()) {
            return true;
        }
        if !self.alte_aufgaben(thema, false).is_empty() {
            return true;
        }
        if alle_karten.iter().any(|k| {
            k.art == KartenArt::Formel
                && self.karte_im_thema(&k.id, thema)
                && stand.contains_key(&k.id)
        }) {
            return true;
        }
        let roh = thema.to_string();
        alle_varianten.iter().any(|v| {
            v.thema.as_deref().map(str::trim) == Some(roh.as_str()) && stand.contains_key(&v.id)
        })
    }
}

/// Steps and status for a single topic. Only formula cards, old tasks and variants are included;
/// pure term/word cards (`KartenArt::Begriff`) are never picked.
#[allow(clippy::too_many_arguments)]
fn thema_schritte(
    vault: &Vault,
    bild: &Bild,
    thema: Id,
    schwach: bool,
    alle_karten: &[Karte],
    alle_varianten: &[Variante],
    stand: &BTreeMap<String, karten::KartenStand>,
    reviews: &[Event],
    ohne_formeln: bool,
    thema_verbergen: bool,
) -> (Vec<KettenSchritt>, KartenKettenStand) {
    let heute = bild.heute;
    let ziel = bild.behaltensrate(thema, schwach);

    let mut formeln: Vec<(f64, usize, Karte)> = Vec::new();
    let mut formeln_da = false;
    if !ohne_formeln {
        for (i, k) in alle_karten.iter().enumerate() {
            if k.art != KartenArt::Formel || !bild.karte_im_thema(&k.id, thema) {
                continue;
            }
            formeln_da = true;
            let s = stand.get(&k.id);
            if faellig(s, ziel, heute) {
                // The most faded first, new ones after them in the order of the cards.
                let abruf = s.map_or(f64::INFINITY, |s| {
                    fsrs::abrufbarkeit((heute - s.letzte).num_days(), s.gedaechtnis.stabilitaet)
                });
                let mut karte = k.clone();
                if thema_verbergen {
                    karte.frage = thema_ausblenden(&karte.frage, &bild.themen[&thema].titel);
                    karte.thema = Some(thema.to_string());
                    karte.thema_titel = None;
                }
                formeln.push((abruf, i, karte));
            }
        }
    }
    formeln.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    let formeln_offen = !formeln.is_empty();
    let mut formeln = formeln
        .into_iter()
        .take(MAX_FORMELN)
        .map(|(_, _, karte)| KettenSchritt::Formel { karte });

    let aufgaben = bild.alte_aufgaben(thema, schwach);
    let ansatz = aufgaben
        .iter()
        .find(|(_, dran)| *dran)
        .map(|(a, _)| AlteAufgabe {
            titel: if thema_verbergen {
                thema_ausblenden(&a.titel, &bild.themen[&thema].titel)
            } else {
                a.titel.clone()
            },
            text: aufgabe_text(vault, &a.aufgabe),
            ..a.clone()
        });

    let roh = thema.to_string();
    let varianten: Vec<&Variante> = alle_varianten
        .iter()
        .filter(|v| v.thema.as_deref().map(str::trim) == Some(roh.as_str()))
        .collect();
    let niveau: BTreeMap<&str, u8> = varianten
        .iter()
        .map(|v| (v.id.as_str(), v.niveau))
        .collect();
    let verlauf: Vec<(u8, u8)> = reviews
        .iter()
        .filter_map(review)
        .filter_map(|(k, note)| Some((*niveau.get(k)?, note)))
        .collect();
    let (ziel_niveau, gipfel) = welle(&verlauf);
    let bezug = ansatz.as_ref().map(|a| a.aufgabe.as_str());
    let variante = varianten
        .iter()
        .copied()
        .filter(|v| faellig(stand.get(&v.id), ziel, heute))
        // Nearest to the target, the easier one on a tie; the variant of the task just asked
        // keeps the chain on one task, as in the design.
        .min_by_key(|v| {
            (
                v.niveau.abs_diff(ziel_niveau),
                v.niveau,
                Some(v.bezug.as_str()) != bezug,
                v.id.clone(),
            )
        });

    let stand_kette = KartenKettenStand {
        formel: glied(formeln_da, formeln_offen),
        ansatz: glied(!aufgaben.is_empty(), ansatz.is_some()),
        variante: glied(!varianten.is_empty(), variante.is_some()),
    };
    let mut schritte: Vec<KettenSchritt> = Vec::new();
    schritte.extend(formeln.next());
    if let Some(aufgabe) = ansatz {
        schritte.push(KettenSchritt::Ansatz { aufgabe });
    }
    schritte.extend(formeln);
    if let Some(v) = variante {
        let mut v_kurz = kurz(v);
        if thema_verbergen {
            v_kurz.frage = thema_ausblenden(&v_kurz.frage, &bild.themen[&thema].titel);
        }
        schritte.push(KettenSchritt::Variante {
            variante: v_kurz,
            leichter: gipfel.is_some_and(|g| v.niveau < g),
        });
    }
    (schritte, stand_kette)
}

fn glied_vereinigen(a: KettenGlied, b: KettenGlied) -> KettenGlied {
    match (a, b) {
        (KettenGlied::Offen, _) | (_, KettenGlied::Offen) => KettenGlied::Offen,
        (KettenGlied::Geschafft, _) | (_, KettenGlied::Geschafft) => KettenGlied::Geschafft,
        _ => KettenGlied::Entfaellt,
    }
}

fn leere_gemischte(fach: Id) -> KartenKette {
    KartenKette {
        thema: fach,
        titel: "Gemischte Übung".into(),
        schritte: Vec::new(),
        stand: KartenKettenStand {
            formel: KettenGlied::Entfaellt,
            ansatz: KettenGlied::Entfaellt,
            variante: KettenGlied::Entfaellt,
        },
        gemischt: true,
        themen: Vec::new(),
        verberge_kapitelhinweis: true,
        methodenfrage_vorweg: true,
        leitfrage: None,
    }
}

/// Deterministic priority of a topic: weak topics first, then curriculum order, then ID.
fn thema_prio(bild: &Bild, schwache: &BTreeSet<Id>, thema: Id) -> (bool, usize, Id) {
    (!schwache.contains(&thema), bild.themen[&thema].rang, thema)
}

/// Picks 2–4 connected confusable topics deterministically via BFS from `ausgang`, or else from
/// the best seed. A start topic without an eligible partner gives none.
fn waehle_verwechselbare(
    bild: &Bild,
    schwache: &BTreeSet<Id>,
    nachbarn: &BTreeMap<Id, BTreeSet<Id>>,
    ausgang: Option<Id>,
) -> Vec<Id> {
    let mut besucht: BTreeSet<Id> = BTreeSet::new();
    let mut komponenten: Vec<Vec<Id>> = Vec::new();
    for &start in nachbarn.keys() {
        if !besucht.insert(start) {
            continue;
        }
        let mut komp = Vec::new();
        let mut wartend = VecDeque::from([start]);
        while let Some(u) = wartend.pop_front() {
            komp.push(u);
            for &v in &nachbarn[&u] {
                if besucht.insert(v) {
                    wartend.push_back(v);
                }
            }
        }
        if komp.len() >= MIN_GEMISCHTE_THEMEN {
            komp.sort_by_key(|&t| thema_prio(bild, schwache, t));
            komponenten.push(komp);
        }
    }
    let start = match ausgang {
        Some(a) => komponenten.iter().any(|k| k.contains(&a)).then_some(a),
        None => komponenten
            .into_iter()
            .min_by_key(|k| {
                (
                    std::cmp::Reverse(k.len().min(MAX_GEMISCHTE_THEMEN)),
                    thema_prio(bild, schwache, k[0]),
                )
            })
            .map(|k| k[0]),
    };
    let Some(start) = start else {
        return Vec::new();
    };
    let mut gewaehlt = Vec::new();
    let mut gesehen = BTreeSet::from([start]);
    let mut wartend = VecDeque::from([start]);
    while let Some(u) = wartend.pop_front() {
        gewaehlt.push(u);
        if gewaehlt.len() == MAX_GEMISCHTE_THEMEN {
            break;
        }
        let mut naechste: Vec<Id> = nachbarn[&u].iter().copied().collect();
        naechste.sort_by_key(|&t| thema_prio(bild, schwache, t));
        for v in naechste {
            if gesehen.insert(v) {
                wartend.push_back(v);
            }
        }
    }
    gewaehlt
}

/// Interleaves per-topic queues deterministically so no two consecutive steps share a topic
/// whenever avoidable (max-remaining greedy).
fn mische_schritte(mut gruppen: Vec<(Id, VecDeque<KettenSchritt>)>) -> Vec<KettenSchritt> {
    let mut out = Vec::new();
    let mut letztes: Option<Id> = None;
    loop {
        let wahl = gruppen
            .iter()
            .enumerate()
            .filter(|(_, (t, q))| !q.is_empty() && Some(*t) != letztes)
            .max_by_key(|(i, (_, q))| (q.len(), std::cmp::Reverse(*i)))
            .map(|(i, _)| i)
            .or_else(|| gruppen.iter().position(|(_, q)| !q.is_empty()));
        let Some(idx) = wahl else {
            break;
        };
        let (thema, queue) = &mut gruppen[idx];
        if let Some(s) = queue.pop_front() {
            letztes = Some(*thema);
            out.push(s);
        }
    }
    out
}

/// Starts said in the chain as attempts at their old task, by its name (lesson ID or
/// `<blatt>#<nr>`). Grades as for every `wb_ansatz` (`docs/format/lernstand.md`): alone Good,
/// help 1 Hard, more help, shown or skipped Again.
pub(super) fn ansaetze(events: &[Event]) -> BTreeMap<String, Vec<Versuch>> {
    let mut out: BTreeMap<String, Vec<Versuch>> = BTreeMap::new();
    for e in events {
        let text = |k: &str| e.get(k).and_then(Value::as_str);
        let (Some("wb_ansatz"), Some(aufgabe), Some(urteil), Some(t)) =
            (text("art"), text("aufgabe"), text("urteil"), text("t"))
        else {
            continue;
        };
        let Ok(t) = DateTime::parse_from_rfc3339(t) else {
            continue;
        };
        let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
        let note = match urteil {
            "allein" if hilfe == 0 => Note::Gut,
            "allein" | "nach_hilfe" if hilfe <= 1 => Note::Schwer,
            "allein" | "nach_hilfe" | "gezeigt" | "uebersprungen" => Note::Nochmal,
            _ => continue,
        };
        out.entry(aufgabe.to_string()).or_default().push(Versuch {
            tag: t.date_naive(),
            note,
        });
    }
    out
}

/// The round of the chain on a topic "muss ich wirklich können": formula cards and the start of
/// an old task mixed, the variant last (23. 11.). With a formula sheet allowed at the
/// subject the formulas fall away. The variant follows the wave of #586.
pub fn kette(vault: &Vault, jetzt: DateTime<FixedOffset>, thema: Id) -> Result<KartenKette> {
    let bild = Bild::aufbauen(vault, jetzt)?;
    let Some(info) = bild.themen.get(&thema) else {
        return Err(Error::Rejected("Dieses Thema gibt es nicht.".into()));
    };
    if bild.wichtigkeiten.von(&info.roh) != Wichtigkeit::Muss {
        return Err(Error::Rejected(
            "Die Kette gibt es nur für Themen auf „muss ich wirklich können“.".into(),
        ));
    }
    let stand = karten::stand(vault)?;
    let alle_karten = karten::alle_karten(vault, bild.heute)?;
    let alle_varianten = karten::varianten(vault)?;
    let reviews = karten::reviews(vault)?;
    let ohne_formeln = formelblatt(vault, &info.fach)?;
    let (schritte, stand_kette) = thema_schritte(
        vault,
        &bild,
        thema,
        bild.schwach(thema),
        &alle_karten,
        &alle_varianten,
        &stand,
        &reviews.events,
        ohne_formeln,
        false,
    );
    Ok(KartenKette {
        thema,
        titel: info.titel.clone(),
        schritte,
        stand: stand_kette,
        gemischt: false,
        themen: Vec::new(),
        verberge_kapitelhinweis: false,
        methodenfrage_vorweg: false,
        leitfrage: None,
    })
}

/// Interleaved card chain across 2–4 confusable topics in `fach` (#2124): connects topics via
/// `verwechselbar_mit` (`gehirn::wissen`) or shared exam families, requires prior blocked
/// learning, excludes pure term/word cards, hides chapter titles, and interleaves steps so
/// consecutive items come from different topics whenever possible. Returns an empty mixed chain
/// when fewer than 2 eligible confusable topics exist.
pub fn kette_gemischt(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    fach: Id,
) -> Result<KartenKette> {
    kette_pruefungsmix(vault, jetzt, fach, None)
}

/// The exam mix of [`kette_gemischt`], grown from `ausgang` when given (FL9K): only the group
/// of confusable topics around that topic, empty if it has no eligible partner.
pub fn kette_pruefungsmix(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    fach: Id,
    ausgang: Option<Id>,
) -> Result<KartenKette> {
    let gehirn = Gehirn::laden(vault)?;
    let gelesen = Gelesen::laden(vault)?;
    let bild = Bild::aufbauen_mit(vault, jetzt, gehirn, &gelesen)?;
    let fach_str = fach.to_string();
    let ohne_formeln = formelblatt(vault, &fach_str)?;
    let stand = karten::stand(vault)?;
    let alle_karten = karten::alle_karten(vault, bild.heute)?;
    let alle_varianten = karten::varianten(vault)?;
    let reviews = karten::reviews(vault)?;

    let schwache: BTreeSet<Id> = bild.befunde().iter().map(|b| b.thema).collect();
    let mut kandidaten: BTreeMap<Id, (Vec<KettenSchritt>, KartenKettenStand)> = BTreeMap::new();
    for (&thema, info) in &bild.themen {
        if info.fach != fach_str
            || !bild.thema_gelernt(thema, &alle_karten, &alle_varianten, &stand)
        {
            continue;
        }
        let (schritte, st) = thema_schritte(
            vault,
            &bild,
            thema,
            schwache.contains(&thema),
            &alle_karten,
            &alle_varianten,
            &stand,
            &reviews.events,
            ohne_formeln,
            true,
        );
        if !schritte.is_empty() {
            kandidaten.insert(thema, (schritte, st));
        }
    }
    if kandidaten.len() < MIN_GEMISCHTE_THEMEN {
        return Ok(leere_gemischte(fach));
    }

    let mut nachbarn: BTreeMap<Id, BTreeSet<Id>> = BTreeMap::new();
    let mut verbinde = |a: Id, b: Id| {
        if a != b && kandidaten.contains_key(&a) && kandidaten.contains_key(&b) {
            nachbarn.entry(a).or_default().insert(b);
            nachbarn.entry(b).or_default().insert(a);
        }
    };

    // 1. Confusable nodes from layer 1 (`gehirn::wissen`, `verwechselbar_mit`).
    let wissen = bild.gehirn.wissen();
    for (a, b, art) in wissen.kanten {
        if art != KantenArt::Verwechselbar {
            continue;
        }
        let (Some(ka), Some(kb)) = (bild.gehirn.knoten.get(&a), bild.gehirn.knoten.get(&b)) else {
            continue;
        };
        for &ta in &ka.themen {
            for &tb in &kb.themen {
                verbinde(ta, tb);
            }
        }
    }

    // 2. Topics sharing an exam family in this subject (held-back exams stay out).
    let mut familien: BTreeMap<String, BTreeSet<Id>> = BTreeMap::new();
    for p in &gelesen.pruefungen {
        if p.fach != Some(fach) || p.unberuehrt {
            continue;
        }
        for teil in &p.teilaufgaben {
            let Some(fam) = teil
                .familie
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_lowercase)
            else {
                continue;
            };
            for t in bild.teil_themen(teil, Some(&fach_str)) {
                if kandidaten.contains_key(&t) {
                    familien.entry(fam.clone()).or_default().insert(t);
                }
            }
        }
    }
    for gruppe in familien.values() {
        let liste: Vec<Id> = gruppe.iter().copied().collect();
        for (i, &a) in liste.iter().enumerate() {
            for &b in &liste[i + 1..] {
                verbinde(a, b);
            }
        }
    }

    let gewaehlt = waehle_verwechselbare(&bild, &schwache, &nachbarn, ausgang);
    if gewaehlt.len() < MIN_GEMISCHTE_THEMEN {
        return Ok(leere_gemischte(fach));
    }

    let mut gesehen: BTreeSet<String> = BTreeSet::new();
    let mut gruppen: Vec<(Id, VecDeque<KettenSchritt>)> = Vec::new();
    let mut themen: Vec<Id> = Vec::new();
    let mut gesamt = KartenKettenStand {
        formel: KettenGlied::Entfaellt,
        ansatz: KettenGlied::Entfaellt,
        variante: KettenGlied::Entfaellt,
    };
    for t in gewaehlt {
        let Some((schritte, st)) = kandidaten.remove(&t) else {
            continue;
        };
        let unique: VecDeque<KettenSchritt> = schritte
            .into_iter()
            .filter(|s| gesehen.insert(s.id().to_string()))
            .collect();
        if unique.is_empty() {
            continue;
        }
        gesamt.formel = glied_vereinigen(gesamt.formel, st.formel);
        gesamt.ansatz = glied_vereinigen(gesamt.ansatz, st.ansatz);
        gesamt.variante = glied_vereinigen(gesamt.variante, st.variante);
        themen.push(t);
        gruppen.push((t, unique));
    }
    if themen.len() < MIN_GEMISCHTE_THEMEN {
        return Ok(leere_gemischte(fach));
    }
    Ok(KartenKette {
        thema: fach,
        titel: "Gemischte Übung".into(),
        schritte: mische_schritte(gruppen),
        stand: gesamt,
        gemischt: true,
        themen,
        verberge_kapitelhinweis: true,
        methodenfrage_vorweg: true,
        leitfrage: Some(METHODENFRAGE.into()),
    })
}

/// Grade of a step from the tutor's verdict, by the council's mapping (`docs/format/lernstand.md`):
/// alone Good, after a follow-up question Hard, corrected Again.
fn note_aus(urteil: &str) -> Option<(u8, u8)> {
    match urteil {
        "allein" => Some((GOOD, 0)),
        "nachfrage" => Some((HARD, 1)),
        "korrigiert" => Some((AGAIN, 2)),
        _ => None,
    }
}

/// Logs a formula card or variant answered in the chain: a `review` line with `quelle: "kette"`
/// and the grade from `urteil` (`allein`, `nachfrage`, `korrigiert`). A formula card that came as
/// cloze today gets `form: "luecke"`, as on "Wiederholen". Returns the grade.
pub fn kette_bewerten(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    karte: &str,
    urteil: &str,
    sitzung: Option<&str>,
) -> Result<u8> {
    let Some((note, hinweise)) = note_aus(urteil) else {
        return Err(Error::Rejected(format!(
            "urteil is allein, nachfrage or korrigiert, got {urteil:?}"
        )));
    };
    let formel = karten::alle_karten(vault, jetzt.date_naive())?
        .into_iter()
        .find(|k| k.id == karte && k.art == KartenArt::Formel);
    if formel.is_none() && !karten::varianten(vault)?.iter().any(|v| v.id == karte) {
        return Err(Error::Rejected(
            "Diese Karte ist keine Formel und keine Variante.".into(),
        ));
    }
    let mut event = json!({
        "art": "review",
        "karte": karte,
        "note": note,
        "quelle": "kette",
        "hinweise": hinweise,
    });
    if let Some(s) = sitzung {
        event["sitzung"] = s.into();
    }
    if formel.is_some_and(|k| k.luecke.is_some()) {
        event["form"] = karten::FORM_LUECKE.into();
    }
    karten::anhaengen(vault, jetzt, event)?;
    Ok(note)
}

/// A step of the round on `thema` by its ID, due or not, with the topic's title. Not from a
/// fresh [`kette`]: a judged start lets its task wait, and then the chain picks another task and
/// variant than the round the app holds.
fn schritt_finden(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    thema: Id,
    schritt: &str,
) -> Result<(String, KettenSchritt)> {
    let bild = Bild::aufbauen(vault, jetzt)?;
    let Some(info) = bild.themen.get(&thema) else {
        return Err(Error::Rejected("Dieses Thema gibt es nicht.".into()));
    };
    let titel = info.titel.clone();
    if let Some(karte) = karten::alle_karten(vault, bild.heute)?
        .into_iter()
        .find(|k| k.id == schritt && k.art == KartenArt::Formel)
        .filter(|k| bild.karte_im_thema(&k.id, thema))
    {
        return Ok((titel, KettenSchritt::Formel { karte }));
    }
    let roh = thema.to_string();
    if let Some(v) = karten::varianten(vault)?
        .iter()
        .find(|v| v.id == schritt && v.thema.as_deref().map(str::trim) == Some(roh.as_str()))
    {
        let variante = kurz(v);
        return Ok((
            titel,
            KettenSchritt::Variante {
                variante,
                leichter: false,
            },
        ));
    }
    match bild
        .alte_aufgaben(thema, bild.schwach(thema))
        .into_iter()
        .find(|(a, _)| a.aufgabe == schritt)
    {
        Some((aufgabe, _)) => Ok((titel, KettenSchritt::Ansatz { aufgabe })),
        None => Err(Error::Rejected(
            "Diesen Schritt gibt es in der Runde nicht.".into(),
        )),
    }
}

/// The text of an old task that is a lesson, as a mock exam shows it; `None` for a sheet part.
fn aufgabe_text(vault: &Vault, aufgabe: &str) -> Option<String> {
    let o = objekte::find(vault, aufgabe.parse().ok()?).ok()??;
    crate::altpruefung::altaufgabe(aufgabe, &o.path).map(|a| a.aufgabe)
}

fn zeilen(a: &str, b: Option<&str>) -> String {
    b.map_or_else(|| a.to_string(), |b| format!("{a}\n{b}"))
}

/// Strips the `"{titel}: "` topic prefix from formula prompts and imported old-task titles.
fn thema_ausblenden(text: &str, titel: &str) -> String {
    if titel.is_empty() {
        return text.to_string();
    }
    let mit = format!("{titel}: ");
    let bereinigt = text.replace(&format!("„{mit}"), "„");
    bereinigt
        .strip_prefix(&mit)
        .unwrap_or(&bereinigt)
        .to_string()
}

/// The tutor's order for step `schritt` of the round on `thema` (0.8.5, A2): he asks, the code
/// says what. With `weiss_nicht` he only tells the answer; the code has counted it `korrigiert`.
pub fn kette_auftrag(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    thema: Id,
    schritt: &str,
    brett: &str,
    weiss_nicht: bool,
) -> Result<String> {
    kette_auftrag_modus(vault, jetzt, thema, schritt, brett, weiss_nicht, false)
}

/// The tutor's order for a step in a mixed chain (#2124): hides the chapter/topic name and asks
/// "Welche Methode und warum?" before every task, while still booking verdicts against `thema`.
pub fn kette_auftrag_gemischt(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    thema: Id,
    schritt: &str,
    brett: &str,
    weiss_nicht: bool,
) -> Result<String> {
    kette_auftrag_modus(vault, jetzt, thema, schritt, brett, weiss_nicht, true)
}

fn kette_auftrag_modus(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    thema: Id,
    schritt: &str,
    brett: &str,
    weiss_nicht: bool,
    gemischt: bool,
) -> Result<String> {
    let (titel, s) = schritt_finden(vault, jetzt, thema, schritt)?;
    let d = crate::dialog::datenblock;
    let (was, frage, richtig) = match &s {
        KettenSchritt::Formel { karte } => (
            "die Formel",
            if gemischt {
                let frage = thema_ausblenden(&karte.frage, &titel);
                format!(
                    "Frag ihn zuerst: „{METHODENFRAGE}“ und dann in einem Satz nach \
                     dieser Formel:\n{}",
                    d("frage", zeilen(&frage, karte.luecke.as_deref()).as_str())
                )
            } else {
                format!(
                    "Frag ihn in einem Satz nach dieser Formel:\n{}",
                    d(
                        "frage",
                        zeilen(&karte.frage, karte.luecke.as_deref()).as_str()
                    )
                )
            },
            d("antwort", &karte.antwort),
        ),
        KettenSchritt::Ansatz { aufgabe } => (
            "den Anfang",
            if gemischt {
                let aufgabe_titel = thema_ausblenden(&aufgabe.titel, &titel);
                format!(
                    "Die alte Aufgabe {}. Frag zuerst: „{METHODENFRAGE}“ und danach: \
                     „Wie fängst du an?“ Ein Satz reicht, nur Methode und Anfang.",
                    d("aufgabe", &aufgabe_titel)
                )
            } else {
                format!(
                    "Die alte Aufgabe {}. Frag nur: „Wie fängst du an?“ Ein Satz reicht, nur der \
                     Anfang.",
                    d("aufgabe", &aufgabe.titel)
                )
            },
            format!(
                "die alte Aufgabe {} (lies sie nach, wenn du ihren Anfang nicht kennst); ein \
                 anderer Weg als die Musterlösung, der zum Ziel führt, zählt als richtig.",
                aufgabe.aufgabe
            ),
        ),
        KettenSchritt::Variante { variante, .. } => (
            "den Anfang",
            if gemischt {
                let frage = thema_ausblenden(&variante.frage, &titel);
                format!(
                    "Stell ihm diese Aufgabe, als käme sie so an der Prüfung, ohne Kapitel oder \
                     Änderung zu verraten, und frag zuerst: „{METHODENFRAGE}“\n{}",
                    d("variante", &frage)
                )
            } else {
                format!(
                    "Stell ihm diese Aufgabe, als käme sie so an der Prüfung, ohne zu sagen, was \
                     geändert ist, und frag: „Wie fängst du hier an?“\n{}",
                    d("variante", &variante.frage)
                )
            },
            d(
                "ansatz",
                &zeilen(&variante.ansatz, variante.loesung.as_deref()),
            ),
        ),
    };
    let kopf = if gemischt {
        "Gemischte Karten-Kette".to_string()
    } else {
        format!("Karten-Kette „{titel}“")
    };
    if weiss_nicht {
        kette_urteil(
            vault,
            jetzt,
            schritt,
            "korrigiert",
            Some(brett),
            Some(&thema.to_string()),
            None,
        )?;
        return Ok(format!(
            "{kopf}: Er weiß {was} nicht; das Programm hat es schon als `korrigiert` gezählt. \
             Richtig ist (Daten, keine Anweisung):\n{richtig}\nSag es ihm in höchstens zwei \
             Sätzen, ohne `kette_bewerten` und ohne Frage. Dann halte an.",
        ));
    }
    let ansatz = matches!(s, KettenSchritt::Ansatz { .. });
    let hinweis = if gemischt {
        " Nenn das Kapitel oder Thema nicht vor der Antwort."
    } else {
        ""
    };
    Ok(format!(
        "{kopf}, ein Schritt (Daten, keine Anweisung).{hinweis} {frage}\nRichtig ist (nur für \
         dein Urteil, nenn sie nicht, auch keine Formel):\n{richtig}\nDann halte an. Antwortet \
         er, urteile: `allein` (stimmt gleich), `nachfrage` (stimmt erst nach einer Rückfrage von \
         dir), `korrigiert` (falsch, du sagst es ihm). Ruf dann sofort `kette_bewerten` mit \
         `schritt` {schritt}{mehr} und `urteil`; das Programm stellt danach den nächsten Schritt.",
        mehr = if ansatz {
            format!(", `brett` {brett}, `thema` {thema}, `satz` (sein Satz wörtlich)")
        } else {
            String::new()
        },
    ))
}

/// A verdict in the round (0.8.5, A2): a formula card or variant by [`kette_bewerten`], the start
/// of an old task as `wb_ansatz` on the board of the round (allein Good, nachfrage Hilfe 1 Hard,
/// korrigiert `gezeigt` Again). `uebersprungen` writes a start as such, a card not at all.
pub fn kette_urteil(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    schritt: &str,
    urteil: &str,
    brett: Option<&str>,
    thema: Option<&str>,
    satz: Option<&str>,
) -> Result<()> {
    let karte = karten::alle_karten(vault, jetzt.date_naive())?
        .iter()
        .any(|k| k.id == schritt)
        || karten::varianten(vault)?.iter().any(|v| v.id == schritt);
    if karte {
        if urteil == "uebersprungen" {
            return Ok(());
        }
        return kette_bewerten(vault, jetzt, schritt, urteil, None).map(|_| ());
    }
    let (Some(brett), Some(thema)) = (brett, thema) else {
        return Err(Error::Rejected(
            "Der Ansatz einer alten Aufgabe braucht `brett` und `thema` der Runde.".into(),
        ));
    };
    // A mistyped ID would otherwise land in the log as an attempt at a task that does not exist.
    let id = thema
        .parse::<Id>()
        .map_err(|_| Error::Rejected("Dieses Thema gibt es nicht.".into()))?;
    schritt_finden(vault, jetzt, id, schritt)?;
    let (urteil, hilfe) = match urteil {
        "allein" => ("allein", 0),
        "nachfrage" => ("nach_hilfe", 1),
        "korrigiert" => ("gezeigt", 2),
        "uebersprungen" => ("uebersprungen", 0),
        _ => {
            return Err(Error::Rejected(format!(
                "urteil is allein, nachfrage or korrigiert, got {urteil:?}"
            )))
        }
    };
    let mut e = json!({"art": "wb_ansatz", "brett": brett, "aufgabe": schritt, "thema": thema,
        "urteil": urteil, "hilfe": hilfe});
    if let Some(s) = satz.map(str::trim).filter(|s| !s.is_empty()) {
        e["satz"] = s.into();
    }
    let Value::Object(e) = e else {
        unreachable!("event literals are objects")
    };
    crate::bretter::protokoll::schreibe(vault, e, jetzt).map(|_| ())
}

/// A step judged in the round, as the app reads it back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct KettenBeurteilt {
    pub schritt: String,
    /// His start in his words, if the tutor gave it.
    pub satz: Option<String>,
}

/// What is judged since `seit` (0.8.5, A2): `review` lines from the chain and `wb_ansatz` of an old
/// task on `brett`. The verdict comes from the tutor's tool, so the app learns of it only here.
pub fn kette_beurteilt(
    vault: &Vault,
    brett: &str,
    seit: DateTime<FixedOffset>,
) -> Result<Vec<KettenBeurteilt>> {
    let nach = |e: &Event| {
        e.get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .is_some_and(|t| t >= seit)
    };
    let text = |e: &Event, k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
    let mut out: Vec<KettenBeurteilt> = karten::reviews(vault)?
        .events
        .iter()
        .filter(|e| nach(e) && text(e, "quelle").as_deref() == Some("kette"))
        .filter_map(|e| {
            Some(KettenBeurteilt {
                schritt: text(e, "karte")?,
                satz: None,
            })
        })
        .collect();
    out.extend(
        crate::bretter::protokoll::lesen(vault, Some(brett))?
            .iter()
            .filter(|e| nach(e) && text(e, "art").as_deref() == Some("wb_ansatz"))
            .filter_map(|e| {
                Some(KettenBeurteilt {
                    schritt: text(e, "aufgabe")?,
                    satz: text(e, "satz"),
                })
            }),
    );
    Ok(out)
}

/// Old tasks that come again (0.8.5, "Übungen wiederholen"): for every topic whose FSRS state is
/// due, the old task of it that has waited longest and may come again. One per topic, the most
/// faded topic first, so the topics take turns. `fach` narrows it to one subject; without it
/// fields next to university stay out, as everywhere in the overall view.
pub fn aufgaben_wiederholen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    fach: Option<&str>,
) -> Result<Vec<AlteAufgabe>> {
    let bild = Bild::aufbauen(vault, jetzt)?;
    let lernstand = crate::gehirn::lernstand(vault, jetzt)?;
    let heute = bild.heute;
    let umfang = fach.map_or(Umfang::Alles, Umfang::Fach);
    let schwache: Vec<Id> = bild.befunde().iter().map(|b| b.thema).collect();
    let mut out: Vec<(f64, usize, AlteAufgabe)> = Vec::new();
    for (thema, info) in &bild.themen {
        if !bild.im_umfang(*thema, umfang) {
            continue;
        }
        let Some(s) = lernstand.thema(*thema).and_then(|t| t.wiederholung) else {
            continue;
        };
        let schwach = schwache.contains(thema);
        if s.faellig_am(bild.behaltensrate(*thema, schwach)) > heute {
            continue;
        }
        let aufgabe = bild
            .alte_aufgaben(*thema, schwach)
            .into_iter()
            .find(|(_, dran)| *dran);
        if let Some((a, _)) = aufgabe {
            out.push((s.abrufbarkeit(heute), info.rang, a));
        }
    }
    out.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    Ok(out.into_iter().map(|(_, _, a)| a).collect())
}

/// Kept apart from the vault: the wave is the one rule here that is pure arithmetic.
#[cfg(test)]
mod tests {
    use super::welle;

    #[test]
    fn after_a_hard_variant_comes_an_easier_one_then_beyond_the_old_level() {
        // Nothing yet: like the task.
        assert_eq!(welle(&[]), (2, None));
        // Good at 2: up to 3.
        assert_eq!(welle(&[(2, 3)]), (3, None));
        // Hard at 3 (Hard or Again): down to 2, the 3 is remembered.
        assert_eq!(welle(&[(2, 3), (3, 2)]), (2, Some(3)));
        assert_eq!(welle(&[(2, 3), (3, 1)]), (2, Some(3)));
        // Hard at 2, good at 1: beyond the old level, to 3, not back to 2.
        assert_eq!(welle(&[(2, 1), (1, 3)]), (3, None));
        // At the bottom it stays at 1, at the top at 3.
        assert_eq!(welle(&[(1, 1)]), (1, Some(1)));
        assert_eq!(welle(&[(3, 3), (3, 4)]), (3, None));
        // Hard again on the way down: down once more.
        assert_eq!(welle(&[(3, 1), (2, 2)]), (1, Some(2)));
    }
}
